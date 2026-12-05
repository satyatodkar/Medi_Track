import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { FirebaseTokenVerifier } from '../src/auth.js';
import type { AppConfig } from '../src/config.js';
import { initFirebase, type FirebaseContext } from '../src/firebase.js';
import { FirestoreDataStore } from '../src/store/firestore-store.js';

const hasEmulators = Boolean(
  process.env.FIRESTORE_EMULATOR_HOST && process.env.FIREBASE_AUTH_EMULATOR_HOST
);

async function createEmulatorUserToken(email: string, password: string): Promise<string> {
  const host = process.env.FIREBASE_AUTH_EMULATOR_HOST!;
  const baseUrl = `http://${host}/identitytoolkit.googleapis.com/v1`;

  const signUp = await fetch(`${baseUrl}/accounts:signUp?key=demo-api-key`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, returnSecureToken: true })
  });

  if (signUp.ok) {
    const data = (await signUp.json()) as { idToken: string };
    return data.idToken;
  }

  const signIn = await fetch(`${baseUrl}/accounts:signInWithPassword?key=demo-api-key`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, returnSecureToken: true })
  });
  if (!signIn.ok) {
    throw new Error(`Auth emulator signIn failed: ${signIn.status}`);
  }
  const data = (await signIn.json()) as { idToken: string };
  return data.idToken;
}

describe.skipIf(!hasEmulators)('Firebase Emulator Suite integration (Auth + Firestore + IDOR)', () => {
  let firebase: FirebaseContext;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let tokenA: string;
  let tokenB: string;

  beforeAll(async () => {
    const config: AppConfig = {
      nodeEnv: 'test',
      host: '127.0.0.1',
      port: 8080,
      logLevel: 'silent',
      bodyLimitBytes: 65536,
      corsOrigins: ['http://localhost:5173'],
      firebaseProjectId: process.env.GCLOUD_PROJECT || 'demo-meditrack'
    };

    firebase = initFirebase(config);
    const store = new FirestoreDataStore(firebase.firestore);
    const tokenVerifier = new FirebaseTokenVerifier(firebase.auth);
    app = await buildApp({ config, tokenVerifier, store, enableLogger: false });

    tokenA = await createEmulatorUserToken(`emu-a-${Date.now()}@example.com`, 'test-pass-1234');
    tokenB = await createEmulatorUserToken(`emu-b-${Date.now()}@example.com`, 'test-pass-1234');
  });

  afterAll(async () => {
    await app?.close();
    await firebase?.close();
  });

  it('verifies real Auth Emulator tokens, runs Firestore transactions, and blocks IDOR access', async () => {
    const ready = await app.inject({ method: 'GET', url: '/readyz' });
    expect(ready.statusCode).toBe(200);
    expect(ready.json()).toEqual({ status: 'ready' });

    const authA = { authorization: `Bearer ${tokenA}` };
    const authB = { authorization: `Bearer ${tokenB}` };

    const patientRes = await app.inject({
      method: 'POST',
      url: '/api/v1/patients',
      headers: authA,
      payload: {
        name: 'Emulator Patient',
        age: 55,
        phone: '+91 9000000010',
        emergencyName: 'Emulator Caregiver',
        emergencyPhone: '9000000011'
      }
    });
    expect(patientRes.statusCode).toBe(201);
    const patientId = patientRes.json().patient.id as string;

    const medRes = await app.inject({
      method: 'POST',
      url: `/api/v1/patients/${patientId}/medicines`,
      headers: authA,
      payload: {
        name: 'EmuTab 250',
        remaining: 5,
        unitsPerDose: 0.5,
        start: '2026-12-01',
        expiry: '2027-12-01',
        times: ['09:00', '21:00']
      }
    });
    expect(medRes.statusCode).toBe(201);
    const medicineId = medRes.json().medicine.id as string;

    const doseRes = await app.inject({
      method: 'POST',
      url: `/api/v1/patients/${patientId}/doses`,
      headers: authA,
      payload: { medicineId, scheduledDay: '2026-12-04', slot: '09:00' }
    });
    expect(doseRes.statusCode).toBe(201);
    expect(doseRes.json().dose.remainingAfter).toBe(4.5);

    const dupRes = await app.inject({
      method: 'POST',
      url: `/api/v1/patients/${patientId}/doses`,
      headers: authA,
      payload: { medicineId, scheduledDay: '2026-12-04', slot: '09:00' }
    });
    expect(dupRes.statusCode).toBe(409);

    // User B with a valid Auth Emulator token cannot access User A's patient or medicine
    const idorPatient = await app.inject({
      method: 'GET',
      url: `/api/v1/patients/${patientId}`,
      headers: authB
    });
    expect(idorPatient.statusCode).toBe(404);

    const idorMed = await app.inject({
      method: 'PATCH',
      url: `/api/v1/patients/${patientId}/medicines/${medicineId}`,
      headers: authB,
      payload: { remaining: 999 }
    });
    expect(idorMed.statusCode).toBe(404);

    // Clean up patient (recursiveDelete in FirestoreDataStore)
    const delRes = await app.inject({
      method: 'DELETE',
      url: `/api/v1/patients/${patientId}`,
      headers: authA
    });
    expect(delRes.statusCode).toBe(204);
  });
});
