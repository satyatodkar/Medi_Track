import type { z } from 'zod';
import type {
  listDosesQuerySchema,
  medicineCreateSchema,
  medicineUpdateSchema,
  patientCreateSchema,
  patientUpdateSchema,
  prescriptionCreateSchema,
  recordDoseSchema,
  refillMedicineSchema,
  upsertUserSchema,
  userSettingsSchema
} from '../schemas.js';

export type UserSettings = z.infer<typeof userSettingsSchema>;
export type UpsertUserInput = z.infer<typeof upsertUserSchema>;
export type PatientCreateInput = z.infer<typeof patientCreateSchema>;
export type PatientUpdateInput = z.infer<typeof patientUpdateSchema>;
export type MedicineCreateInput = z.infer<typeof medicineCreateSchema>;
export type MedicineUpdateInput = z.infer<typeof medicineUpdateSchema>;
export type RecordDoseInput = z.infer<typeof recordDoseSchema>;
export type RefillMedicineInput = z.infer<typeof refillMedicineSchema>;
export type ListDosesQuery = z.infer<typeof listDosesQuerySchema>;
export type PrescriptionCreateInput = z.infer<typeof prescriptionCreateSchema>;

export interface UserDoc {
  uid: string;
  timezone: string;
  settings: UserSettings;
  createdAt: string;
  updatedAt: string;
}

export interface PatientDoc {
  id: string;
  name: string;
  age: number;
  phone: string;
  emergencyName: string;
  emergencyPhone: string;
  createdAt: string;
  updatedAt: string;
}

export interface MedicineDoc {
  id: string;
  patientId: string;
  name: string;
  remaining: number;
  initial: number;
  unitsPerDose: number;
  start: string;
  expiry: string;
  times: string[];
  scheduleFrom: string;
  instructions: '' | 'before' | 'after' | 'with' | 'empty' | 'bedtime';
  doctor: string;
  prescription: string;
  prescriptionFileId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DoseDoc {
  id: string;
  type: 'taken' | 'refill';
  patientId: string;
  medicineId: string;
  medicineName: string;
  scheduledDay: string | null;
  slot: string | null;
  units: number;
  remainingAfter: number;
  source: 'app' | 'notification';
  at: string;
}

export interface PrescriptionMetadataDoc {
  id: string;
  patientId: string;
  medicineId: string;
  name: string;
  contentType: 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf';
  sizeBytes: number;
  storagePath: string;
  createdAt: string;
}

export interface MediTrackStore {
  ping(): Promise<void>;
  getUser(uid: string): Promise<UserDoc>;
  upsertUser(uid: string, input: UpsertUserInput): Promise<UserDoc>;

  listPatients(uid: string): Promise<PatientDoc[]>;
  getPatient(uid: string, patientId: string): Promise<PatientDoc>;
  createPatient(uid: string, input: PatientCreateInput): Promise<PatientDoc>;
  updatePatient(uid: string, patientId: string, input: PatientUpdateInput): Promise<PatientDoc>;
  deletePatient(uid: string, patientId: string): Promise<void>;

  listMedicines(uid: string, patientId: string): Promise<MedicineDoc[]>;
  getMedicine(uid: string, patientId: string, medicineId: string): Promise<MedicineDoc>;
  createMedicine(uid: string, patientId: string, input: MedicineCreateInput): Promise<MedicineDoc>;
  updateMedicine(uid: string, patientId: string, medicineId: string, input: MedicineUpdateInput): Promise<MedicineDoc>;
  deleteMedicine(uid: string, patientId: string, medicineId: string): Promise<void>;

  listDoses(uid: string, patientId: string, query: ListDosesQuery): Promise<DoseDoc[]>;
  recordDose(uid: string, patientId: string, input: RecordDoseInput): Promise<DoseDoc>;
  undoDose(uid: string, patientId: string, doseId: string): Promise<{ medicineId: string; remaining: number }>;
  refillMedicine(uid: string, patientId: string, medicineId: string, input: RefillMedicineInput): Promise<DoseDoc>;

  listPrescriptions(uid: string, patientId: string): Promise<PrescriptionMetadataDoc[]>;
  getPrescription(uid: string, patientId: string, fileId: string): Promise<PrescriptionMetadataDoc>;
  createPrescription(uid: string, patientId: string, input: PrescriptionCreateInput): Promise<PrescriptionMetadataDoc>;
  deletePrescription(uid: string, patientId: string, fileId: string): Promise<void>;
}
