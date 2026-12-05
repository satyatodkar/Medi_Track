import { conflict, notFound } from '../errors.js';
import {
  applyMedicineUpdate,
  applyPatientUpdate,
  buildDefaultUser,
  buildNewMedicine,
  buildNewPatient,
  buildPrescriptionMetadata,
  filterAndSortDoses,
  mergeUserDoc,
  prepareRefill,
  prepareTakenDose,
  prepareUndoDose,
  takenDoseDocId
} from './shared.js';
import type {
  DoseDoc,
  ListDosesQuery,
  MediTrackStore,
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
  UserDoc
} from './types.js';

interface PatientBucket {
  patient: PatientDoc;
  medicines: Map<string, MedicineDoc>;
  doses: Map<string, DoseDoc>;
  prescriptions: Map<string, PrescriptionMetadataDoc>;
}

interface UserBucket {
  user: UserDoc;
  patients: Map<string, PatientBucket>;
}

/**
 * In-memory implementation mirroring the exact Firestore `users/{uid}/...` hierarchy
 * and atomic slot idempotency for deterministic unit/IDOR tests without network dependencies.
 */
export class MemoryDataStore implements MediTrackStore {
  private readonly users = new Map<string, UserBucket>();
  private healthy = true;

  setHealthy(healthy: boolean): void {
    this.healthy = healthy;
  }

  private getOrCreateUserBucket(uid: string): UserBucket {
    let bucket = this.users.get(uid);
    if (!bucket) {
      bucket = {
        user: buildDefaultUser(uid, new Date().toISOString()),
        patients: new Map()
      };
      this.users.set(uid, bucket);
    }
    return bucket;
  }

  private requirePatientBucket(uid: string, patientId: string): PatientBucket {
    const bucket = this.users.get(uid)?.patients.get(patientId);
    if (!bucket) throw notFound('Patient not found.');
    return bucket;
  }

  async ping(): Promise<void> {
    if (!this.healthy) {
      throw new Error('Store unavailable.');
    }
  }

  async getUser(uid: string): Promise<UserDoc> {
    const existing = this.users.get(uid)?.user;
    return existing ? { ...existing, settings: { ...existing.settings } } : buildDefaultUser(uid, new Date().toISOString());
  }

  async upsertUser(uid: string, input: UpsertUserInput): Promise<UserDoc> {
    const bucket = this.getOrCreateUserBucket(uid);
    bucket.user = mergeUserDoc(uid, bucket.user, input, new Date().toISOString());
    return { ...bucket.user, settings: { ...bucket.user.settings } };
  }

  async listPatients(uid: string): Promise<PatientDoc[]> {
    const patients = this.users.get(uid)?.patients;
    if (!patients) return [];
    return [...patients.values()].map(entry => ({ ...entry.patient }));
  }

  async getPatient(uid: string, patientId: string): Promise<PatientDoc> {
    return { ...this.requirePatientBucket(uid, patientId).patient };
  }

  async createPatient(uid: string, input: PatientCreateInput): Promise<PatientDoc> {
    const bucket = this.getOrCreateUserBucket(uid);
    const patient = buildNewPatient(input, new Date().toISOString());
    bucket.patients.set(patient.id, {
      patient,
      medicines: new Map(),
      doses: new Map(),
      prescriptions: new Map()
    });
    return { ...patient };
  }

  async updatePatient(uid: string, patientId: string, input: PatientUpdateInput): Promise<PatientDoc> {
    const patientBucket = this.requirePatientBucket(uid, patientId);
    patientBucket.patient = applyPatientUpdate(patientBucket.patient, input, new Date().toISOString());
    return { ...patientBucket.patient };
  }

  async deletePatient(uid: string, patientId: string): Promise<void> {
    const userBucket = this.users.get(uid);
    if (!userBucket?.patients.has(patientId)) {
      throw notFound('Patient not found.');
    }
    userBucket.patients.delete(patientId);
  }

  async listMedicines(uid: string, patientId: string): Promise<MedicineDoc[]> {
    const bucket = this.requirePatientBucket(uid, patientId);
    return [...bucket.medicines.values()].map(med => ({ ...med, times: [...med.times] }));
  }

  async getMedicine(uid: string, patientId: string, medicineId: string): Promise<MedicineDoc> {
    const med = this.requirePatientBucket(uid, patientId).medicines.get(medicineId);
    if (!med) throw notFound('Medicine not found.');
    return { ...med, times: [...med.times] };
  }

  async createMedicine(uid: string, patientId: string, input: MedicineCreateInput): Promise<MedicineDoc> {
    const bucket = this.requirePatientBucket(uid, patientId);
    const medicine = buildNewMedicine(patientId, input, new Date().toISOString());
    bucket.medicines.set(medicine.id, medicine);
    return { ...medicine, times: [...medicine.times] };
  }

  async updateMedicine(
    uid: string,
    patientId: string,
    medicineId: string,
    input: MedicineUpdateInput
  ): Promise<MedicineDoc> {
    const bucket = this.requirePatientBucket(uid, patientId);
    const existing = bucket.medicines.get(medicineId);
    if (!existing) throw notFound('Medicine not found.');
    const next = applyMedicineUpdate(existing, input, new Date().toISOString());
    bucket.medicines.set(medicineId, next);
    return { ...next, times: [...next.times] };
  }

  async deleteMedicine(uid: string, patientId: string, medicineId: string): Promise<void> {
    const bucket = this.requirePatientBucket(uid, patientId);
    if (!bucket.medicines.delete(medicineId)) {
      throw notFound('Medicine not found.');
    }
  }

  async listDoses(uid: string, patientId: string, query: ListDosesQuery): Promise<DoseDoc[]> {
    const bucket = this.requirePatientBucket(uid, patientId);
    return filterAndSortDoses([...bucket.doses.values()], query);
  }

  async recordDose(uid: string, patientId: string, input: RecordDoseInput): Promise<DoseDoc> {
    const bucket = this.requirePatientBucket(uid, patientId);
    const med = bucket.medicines.get(input.medicineId);
    if (!med) throw notFound('Medicine not found.');
    const doseId = takenDoseDocId(input.medicineId, input.scheduledDay, input.slot);
    if (bucket.doses.has(doseId)) {
      throw conflict('Dose already recorded for this schedule slot.', 'DOSE_ALREADY_RECORDED');
    }
    const nowIso = new Date().toISOString();
    const { nextRemaining, dose } = prepareTakenDose(patientId, med, input, nowIso);
    bucket.medicines.set(med.id, { ...med, remaining: nextRemaining, updatedAt: nowIso });
    bucket.doses.set(dose.id, dose);
    return { ...dose };
  }

  async undoDose(
    uid: string,
    patientId: string,
    doseId: string
  ): Promise<{ medicineId: string; remaining: number }> {
    const bucket = this.requirePatientBucket(uid, patientId);
    const dose = bucket.doses.get(doseId);
    if (!dose) throw notFound('Dose record not found.');
    const med = bucket.medicines.get(dose.medicineId);
    if (!med) throw notFound('Medicine not found.');
    const nextRemaining = prepareUndoDose(med, dose);
    bucket.medicines.set(med.id, { ...med, remaining: nextRemaining, updatedAt: new Date().toISOString() });
    bucket.doses.delete(doseId);
    return { medicineId: dose.medicineId, remaining: nextRemaining };
  }

  async refillMedicine(
    uid: string,
    patientId: string,
    medicineId: string,
    input: RefillMedicineInput
  ): Promise<DoseDoc> {
    const bucket = this.requirePatientBucket(uid, patientId);
    const med = bucket.medicines.get(medicineId);
    if (!med) throw notFound('Medicine not found.');
    const nowIso = new Date().toISOString();
    const { nextRemaining, nextExpiry, dose } = prepareRefill(patientId, med, input, nowIso);
    bucket.medicines.set(med.id, { ...med, remaining: nextRemaining, expiry: nextExpiry, updatedAt: nowIso });
    bucket.doses.set(dose.id, dose);
    return { ...dose };
  }

  async listPrescriptions(uid: string, patientId: string): Promise<PrescriptionMetadataDoc[]> {
    const bucket = this.requirePatientBucket(uid, patientId);
    return [...bucket.prescriptions.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async getPrescription(uid: string, patientId: string, fileId: string): Promise<PrescriptionMetadataDoc> {
    const bucket = this.requirePatientBucket(uid, patientId);
    const rx = bucket.prescriptions.get(fileId);
    if (!rx) throw notFound('Prescription file not found.');
    return { ...rx };
  }

  async createPrescription(
    uid: string,
    patientId: string,
    input: PrescriptionCreateInput
  ): Promise<PrescriptionMetadataDoc> {
    const bucket = this.requirePatientBucket(uid, patientId);
    const med = bucket.medicines.get(input.medicineId);
    if (!med) throw notFound('Medicine not found.');
    const nowIso = new Date().toISOString();
    const metadata = buildPrescriptionMetadata(uid, patientId, input, nowIso);
    bucket.prescriptions.set(metadata.id, metadata);
    bucket.medicines.set(med.id, { ...med, prescriptionFileId: metadata.id, updatedAt: nowIso });
    return { ...metadata };
  }

  async deletePrescription(uid: string, patientId: string, fileId: string): Promise<void> {
    const bucket = this.requirePatientBucket(uid, patientId);
    const rx = bucket.prescriptions.get(fileId);
    if (!rx) throw notFound('Prescription file not found.');
    bucket.prescriptions.delete(fileId);
    const med = bucket.medicines.get(rx.medicineId);
    if (med && med.prescriptionFileId === fileId) {
      bucket.medicines.set(med.id, { ...med, prescriptionFileId: null, updatedAt: new Date().toISOString() });
    }
  }
}
