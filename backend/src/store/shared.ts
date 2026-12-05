import { randomUUID } from 'node:crypto';
import { badRequest, conflict } from '../errors.js';
import { MAX_QUANTITY, round2 } from '../schemas.js';
import type {
  DoseDoc,
  ListDosesQuery,
  MedicineCreateInput,
  MedicineDoc,
  MedicineUpdateInput,
  PatientCreateInput,
  PatientDoc,
  PatientUpdateInput,
  PrescriptionCreateInput,
  PrescriptionMetadataDoc,
  RecordDoseInput,
  RefillMedicineInput,
  UpsertUserInput,
  UserDoc,
  UserSettings
} from './types.js';

export const DEFAULT_TIMEZONE = 'Asia/Kolkata';
export const DEFAULT_SETTINGS: UserSettings = {
  theme: 'system',
  textSize: 'normal',
  sound: 'voice'
};

export function takenDoseDocId(medicineId: string, scheduledDay: string, slot: string): string {
  return `taken_${medicineId}_${scheduledDay}_${slot.replace(':', '-')}`;
}

export function buildDefaultUser(uid: string, nowIso: string): UserDoc {
  return {
    uid,
    timezone: DEFAULT_TIMEZONE,
    settings: { ...DEFAULT_SETTINGS },
    createdAt: nowIso,
    updatedAt: nowIso
  };
}

export function mergeUserDoc(uid: string, existing: UserDoc | null, input: UpsertUserInput, nowIso: string): UserDoc {
  const base = existing ?? buildDefaultUser(uid, nowIso);
  return {
    uid,
    timezone: input.timezone ?? base.timezone,
    settings: {
      ...base.settings,
      ...input.settings
    },
    createdAt: base.createdAt,
    updatedAt: nowIso
  };
}

export function buildNewPatient(input: PatientCreateInput, nowIso: string): PatientDoc {
  return {
    id: `p-${randomUUID()}`,
    name: input.name,
    age: input.age,
    phone: input.phone,
    emergencyName: input.emergencyName,
    emergencyPhone: input.emergencyPhone,
    createdAt: nowIso,
    updatedAt: nowIso
  };
}

export function applyPatientUpdate(existing: PatientDoc, input: PatientUpdateInput, nowIso: string): PatientDoc {
  return {
    ...existing,
    ...input,
    updatedAt: nowIso
  };
}

export function buildNewMedicine(patientId: string, input: MedicineCreateInput, nowIso: string): MedicineDoc {
  return {
    id: `m-${randomUUID()}`,
    patientId,
    name: input.name,
    remaining: round2(input.remaining),
    initial: round2(input.remaining),
    unitsPerDose: round2(input.unitsPerDose),
    start: input.start,
    expiry: input.expiry,
    times: input.times,
    scheduleFrom: nowIso,
    instructions: input.instructions,
    doctor: input.doctor,
    prescription: input.prescription,
    prescriptionFileId: null,
    createdAt: nowIso,
    updatedAt: nowIso
  };
}

export function applyMedicineUpdate(existing: MedicineDoc, input: MedicineUpdateInput, nowIso: string): MedicineDoc {
  const nextStart = input.start ?? existing.start;
  const nextExpiry = input.expiry ?? existing.expiry;
  if (nextExpiry < nextStart) {
    throw badRequest('Expiry date cannot be before starting date.');
  }
  return {
    ...existing,
    ...(input.name !== undefined ? { name: input.name } : {}),
    ...(input.remaining !== undefined ? { remaining: round2(input.remaining) } : {}),
    ...(input.unitsPerDose !== undefined ? { unitsPerDose: round2(input.unitsPerDose) } : {}),
    start: nextStart,
    expiry: nextExpiry,
    ...(input.times !== undefined ? { times: input.times } : {}),
    ...(input.instructions !== undefined ? { instructions: input.instructions } : {}),
    ...(input.doctor !== undefined ? { doctor: input.doctor } : {}),
    ...(input.prescription !== undefined ? { prescription: input.prescription } : {}),
    updatedAt: nowIso
  };
}

export function prepareTakenDose(
  patientId: string,
  medicine: MedicineDoc,
  input: RecordDoseInput,
  nowIso: string
): { nextRemaining: number; dose: DoseDoc } {
  if (medicine.expiry < input.scheduledDay) {
    throw conflict('Medicine is expired on the scheduled day.', 'MEDICINE_EXPIRED');
  }
  if (medicine.remaining < medicine.unitsPerDose) {
    throw conflict('Medicine is out of stock. Refill before recording a dose.', 'OUT_OF_STOCK');
  }
  const nextRemaining = round2(Math.max(0, medicine.remaining - medicine.unitsPerDose));
  const dose: DoseDoc = {
    id: takenDoseDocId(medicine.id, input.scheduledDay, input.slot),
    type: 'taken',
    patientId,
    medicineId: medicine.id,
    medicineName: medicine.name,
    scheduledDay: input.scheduledDay,
    slot: input.slot,
    units: medicine.unitsPerDose,
    remainingAfter: nextRemaining,
    source: input.source,
    at: nowIso
  };
  return { nextRemaining, dose };
}

export function prepareUndoDose(medicine: MedicineDoc, dose: DoseDoc): number {
  if (dose.type !== 'taken') {
    throw badRequest('Only taken dose records can be undone.');
  }
  return round2(Math.min(MAX_QUANTITY, medicine.remaining + dose.units));
}

export function prepareRefill(
  patientId: string,
  medicine: MedicineDoc,
  input: RefillMedicineInput,
  nowIso: string
): { nextRemaining: number; nextExpiry: string; dose: DoseDoc } {
  if (input.expiry && input.expiry < medicine.start) {
    throw badRequest('Expiry date cannot be before medicine starting date.');
  }
  const nextRemaining = round2(medicine.remaining + input.units);
  if (nextRemaining > MAX_QUANTITY) {
    throw badRequest(`Total remaining quantity cannot exceed ${MAX_QUANTITY}.`);
  }
  const nextExpiry = input.expiry ?? medicine.expiry;
  const dose: DoseDoc = {
    id: `refill_${randomUUID()}`,
    type: 'refill',
    patientId,
    medicineId: medicine.id,
    medicineName: medicine.name,
    scheduledDay: null,
    slot: null,
    units: round2(input.units),
    remainingAfter: nextRemaining,
    source: 'app',
    at: nowIso
  };
  return { nextRemaining, nextExpiry, dose };
}

export function buildPrescriptionMetadata(
  uid: string,
  patientId: string,
  input: PrescriptionCreateInput,
  nowIso: string
): PrescriptionMetadataDoc {
  const id = `rx-${randomUUID()}`;
  return {
    id,
    patientId,
    medicineId: input.medicineId,
    name: input.name,
    contentType: input.contentType,
    sizeBytes: input.sizeBytes,
    storagePath: `users/${uid}/patients/${patientId}/prescriptions/${id}`,
    createdAt: nowIso
  };
}

export function filterAndSortDoses(doses: DoseDoc[], query: ListDosesQuery): DoseDoc[] {
  return doses
    .filter(dose => {
      if (query.medicineId && dose.medicineId !== query.medicineId) return false;
      const day = dose.scheduledDay ?? dose.at.slice(0, 10);
      if (query.fromDay && day < query.fromDay) return false;
      if (query.toDay && day > query.toDay) return false;
      return true;
    })
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, query.limit);
}
