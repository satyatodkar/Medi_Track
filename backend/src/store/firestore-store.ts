import type { Firestore } from 'firebase-admin/firestore';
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

export class FirestoreDataStore implements MediTrackStore {
  private readonly db: Firestore;

  constructor(db: Firestore) {
    this.db = db;
  }

  private userRef(uid: string) {
    return this.db.collection('users').doc(uid);
  }

  private patientsCol(uid: string) {
    return this.userRef(uid).collection('patients');
  }

  private patientRef(uid: string, patientId: string) {
    return this.patientsCol(uid).doc(patientId);
  }

  private medicinesCol(uid: string, patientId: string) {
    return this.patientRef(uid, patientId).collection('medicines');
  }

  private dosesCol(uid: string, patientId: string) {
    return this.patientRef(uid, patientId).collection('doses');
  }

  private prescriptionsCol(uid: string, patientId: string) {
    return this.patientRef(uid, patientId).collection('prescriptions');
  }

  private async assertPatientExists(uid: string, patientId: string): Promise<void> {
    const snap = await this.patientRef(uid, patientId).get();
    if (!snap.exists) {
      throw notFound('Patient not found.');
    }
  }

  async ping(): Promise<void> {
    await this.db.collection('users').limit(1).get();
  }

  async getUser(uid: string): Promise<UserDoc> {
    const snap = await this.userRef(uid).get();
    if (!snap.exists) {
      return buildDefaultUser(uid, new Date().toISOString());
    }
    return snap.data() as UserDoc;
  }

  async upsertUser(uid: string, input: UpsertUserInput): Promise<UserDoc> {
    const ref = this.userRef(uid);
    return this.db.runTransaction(async tx => {
      const snap = await tx.get(ref);
      const existing = snap.exists ? (snap.data() as UserDoc) : null;
      const next = mergeUserDoc(uid, existing, input, new Date().toISOString());
      tx.set(ref, next);
      return next;
    });
  }

  async listPatients(uid: string): Promise<PatientDoc[]> {
    const snap = await this.patientsCol(uid).orderBy('createdAt', 'asc').get();
    return snap.docs.map(doc => doc.data() as PatientDoc);
  }

  async getPatient(uid: string, patientId: string): Promise<PatientDoc> {
    const snap = await this.patientRef(uid, patientId).get();
    if (!snap.exists) {
      throw notFound('Patient not found.');
    }
    return snap.data() as PatientDoc;
  }

  async createPatient(uid: string, input: PatientCreateInput): Promise<PatientDoc> {
    const nowIso = new Date().toISOString();
    const patient = buildNewPatient(input, nowIso);
    await this.patientRef(uid, patient.id).create(patient);
    return patient;
  }

  async updatePatient(uid: string, patientId: string, input: PatientUpdateInput): Promise<PatientDoc> {
    const ref = this.patientRef(uid, patientId);
    return this.db.runTransaction(async tx => {
      const snap = await tx.get(ref);
      if (!snap.exists) {
        throw notFound('Patient not found.');
      }
      const next = applyPatientUpdate(snap.data() as PatientDoc, input, new Date().toISOString());
      tx.set(ref, next);
      return next;
    });
  }

  async deletePatient(uid: string, patientId: string): Promise<void> {
    const ref = this.patientRef(uid, patientId);
    const snap = await ref.get();
    if (!snap.exists) {
      throw notFound('Patient not found.');
    }
    await this.db.recursiveDelete(ref);
  }

  async listMedicines(uid: string, patientId: string): Promise<MedicineDoc[]> {
    await this.assertPatientExists(uid, patientId);
    const snap = await this.medicinesCol(uid, patientId).orderBy('createdAt', 'asc').get();
    return snap.docs.map(doc => doc.data() as MedicineDoc);
  }

  async getMedicine(uid: string, patientId: string, medicineId: string): Promise<MedicineDoc> {
    const snap = await this.medicinesCol(uid, patientId).doc(medicineId).get();
    if (!snap.exists) {
      throw notFound('Medicine not found.');
    }
    return snap.data() as MedicineDoc;
  }

  async createMedicine(uid: string, patientId: string, input: MedicineCreateInput): Promise<MedicineDoc> {
    await this.assertPatientExists(uid, patientId);
    const medicine = buildNewMedicine(patientId, input, new Date().toISOString());
    await this.medicinesCol(uid, patientId).doc(medicine.id).create(medicine);
    return medicine;
  }

  async updateMedicine(
    uid: string,
    patientId: string,
    medicineId: string,
    input: MedicineUpdateInput
  ): Promise<MedicineDoc> {
    const ref = this.medicinesCol(uid, patientId).doc(medicineId);
    return this.db.runTransaction(async tx => {
      const snap = await tx.get(ref);
      if (!snap.exists) {
        throw notFound('Medicine not found.');
      }
      const next = applyMedicineUpdate(snap.data() as MedicineDoc, input, new Date().toISOString());
      tx.set(ref, next);
      return next;
    });
  }

  async deleteMedicine(uid: string, patientId: string, medicineId: string): Promise<void> {
    const ref = this.medicinesCol(uid, patientId).doc(medicineId);
    const snap = await ref.get();
    if (!snap.exists) {
      throw notFound('Medicine not found.');
    }
    await ref.delete();
  }

  async listDoses(uid: string, patientId: string, query: ListDosesQuery): Promise<DoseDoc[]> {
    await this.assertPatientExists(uid, patientId);
    const snap = await this.dosesCol(uid, patientId).get();
    const doses = snap.docs.map(doc => doc.data() as DoseDoc);
    return filterAndSortDoses(doses, query);
  }

  async recordDose(uid: string, patientId: string, input: RecordDoseInput): Promise<DoseDoc> {
    const patientRef = this.patientRef(uid, patientId);
    const medRef = this.medicinesCol(uid, patientId).doc(input.medicineId);
    const doseId = takenDoseDocId(input.medicineId, input.scheduledDay, input.slot);
    const doseRef = this.dosesCol(uid, patientId).doc(doseId);

    return this.db.runTransaction(async tx => {
      const [patientSnap, medSnap, doseSnap] = await Promise.all([
        tx.get(patientRef),
        tx.get(medRef),
        tx.get(doseRef)
      ]);
      if (!patientSnap.exists) throw notFound('Patient not found.');
      if (!medSnap.exists) throw notFound('Medicine not found.');
      if (doseSnap.exists) {
        throw conflict('Dose already recorded for this schedule slot.', 'DOSE_ALREADY_RECORDED');
      }
      const nowIso = new Date().toISOString();
      const { nextRemaining, dose } = prepareTakenDose(
        patientId,
        medSnap.data() as MedicineDoc,
        input,
        nowIso
      );
      tx.update(medRef, { remaining: nextRemaining, updatedAt: nowIso });
      tx.create(doseRef, dose);
      return dose;
    });
  }

  async undoDose(
    uid: string,
    patientId: string,
    doseId: string
  ): Promise<{ medicineId: string; remaining: number }> {
    const doseRef = this.dosesCol(uid, patientId).doc(doseId);
    return this.db.runTransaction(async tx => {
      const doseSnap = await tx.get(doseRef);
      if (!doseSnap.exists) throw notFound('Dose record not found.');
      const dose = doseSnap.data() as DoseDoc;
      const medRef = this.medicinesCol(uid, patientId).doc(dose.medicineId);
      const medSnap = await tx.get(medRef);
      if (!medSnap.exists) throw notFound('Medicine not found.');
      const nextRemaining = prepareUndoDose(medSnap.data() as MedicineDoc, dose);
      tx.update(medRef, { remaining: nextRemaining, updatedAt: new Date().toISOString() });
      tx.delete(doseRef);
      return { medicineId: dose.medicineId, remaining: nextRemaining };
    });
  }

  async refillMedicine(
    uid: string,
    patientId: string,
    medicineId: string,
    input: RefillMedicineInput
  ): Promise<DoseDoc> {
    const medRef = this.medicinesCol(uid, patientId).doc(medicineId);
    return this.db.runTransaction(async tx => {
      const medSnap = await tx.get(medRef);
      if (!medSnap.exists) throw notFound('Medicine not found.');
      const nowIso = new Date().toISOString();
      const { nextRemaining, nextExpiry, dose } = prepareRefill(
        patientId,
        medSnap.data() as MedicineDoc,
        input,
        nowIso
      );
      const doseRef = this.dosesCol(uid, patientId).doc(dose.id);
      tx.update(medRef, { remaining: nextRemaining, expiry: nextExpiry, updatedAt: nowIso });
      tx.create(doseRef, dose);
      return dose;
    });
  }

  async listPrescriptions(uid: string, patientId: string): Promise<PrescriptionMetadataDoc[]> {
    await this.assertPatientExists(uid, patientId);
    const snap = await this.prescriptionsCol(uid, patientId).orderBy('createdAt', 'desc').get();
    return snap.docs.map(doc => doc.data() as PrescriptionMetadataDoc);
  }

  async getPrescription(uid: string, patientId: string, fileId: string): Promise<PrescriptionMetadataDoc> {
    const snap = await this.prescriptionsCol(uid, patientId).doc(fileId).get();
    if (!snap.exists) throw notFound('Prescription file not found.');
    return snap.data() as PrescriptionMetadataDoc;
  }

  async createPrescription(
    uid: string,
    patientId: string,
    input: PrescriptionCreateInput
  ): Promise<PrescriptionMetadataDoc> {
    const patientRef = this.patientRef(uid, patientId);
    const medRef = this.medicinesCol(uid, patientId).doc(input.medicineId);
    return this.db.runTransaction(async tx => {
      const [patientSnap, medSnap] = await Promise.all([tx.get(patientRef), tx.get(medRef)]);
      if (!patientSnap.exists) throw notFound('Patient not found.');
      if (!medSnap.exists) throw notFound('Medicine not found.');
      const nowIso = new Date().toISOString();
      const metadata = buildPrescriptionMetadata(uid, patientId, input, nowIso);
      tx.create(this.prescriptionsCol(uid, patientId).doc(metadata.id), metadata);
      tx.update(medRef, { prescriptionFileId: metadata.id, updatedAt: nowIso });
      return metadata;
    });
  }

  async deletePrescription(uid: string, patientId: string, fileId: string): Promise<void> {
    const rxRef = this.prescriptionsCol(uid, patientId).doc(fileId);
    await this.db.runTransaction(async tx => {
      const rxSnap = await tx.get(rxRef);
      if (!rxSnap.exists) throw notFound('Prescription file not found.');
      const rx = rxSnap.data() as PrescriptionMetadataDoc;
      const medRef = this.medicinesCol(uid, patientId).doc(rx.medicineId);
      const medSnap = await tx.get(medRef);
      tx.delete(rxRef);
      if (medSnap.exists && (medSnap.data() as MedicineDoc).prescriptionFileId === fileId) {
        tx.update(medRef, { prescriptionFileId: null, updatedAt: new Date().toISOString() });
      }
    });
  }
}
