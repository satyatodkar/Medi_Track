import { afterEach, describe, expect, it } from 'vitest';
import { createTestContext } from './helpers.js';

const AUTH_A = { authorization: 'Bearer token-user-a' };
const AUTH_B = { authorization: 'Bearer token-user-b' };

describe('Authentication and IDOR isolation', () => {
  const appsToClose: Array<{ close: () => Promise<void> }> = [];

  afterEach(async () => {
    while (appsToClose.length) {
      await appsToClose.pop()?.close();
    }
  });

  it('rejects unauthenticated requests on every /api/v1 route with 401', async () => {
    const { app } = await createTestContext();
    appsToClose.push(app);

    const requests = [
      { method: 'GET' as const, url: '/api/v1/me' },
      { method: 'PUT' as const, url: '/api/v1/me', payload: { timezone: 'Asia/Kolkata' } },
      { method: 'GET' as const, url: '/api/v1/patients' },
      { method: 'POST' as const, url: '/api/v1/patients', payload: {} },
      { method: 'GET' as const, url: '/api/v1/patients/p-1' },
      { method: 'GET' as const, url: '/api/v1/patients/p-1/medicines' },
      { method: 'GET' as const, url: '/api/v1/patients/p-1/doses' },
      { method: 'GET' as const, url: '/api/v1/patients/p-1/prescriptions' }
    ];

    for (const req of requests) {
      const noHeader = await app.inject(req);
      expect(noHeader.statusCode).toBe(401);

      const badToken = await app.inject({
        ...req,
        headers: { authorization: 'Bearer invalid-token' }
      });
      expect(badToken.statusCode).toBe(401);
    }
  });

  it('prevents User B from reading, updating, or deleting User A patients, medicines, doses, refills, and prescriptions', async () => {
    const { app } = await createTestContext();
    appsToClose.push(app);

    // User A creates patient, medicine, dose, refill, and prescription metadata
    const pRes = await app.inject({
      method: 'POST',
      url: '/api/v1/patients',
      headers: AUTH_A,
      payload: {
        name: 'Test Patient Alpha',
        age: 62,
        phone: '+91 9000000001',
        emergencyName: 'Caregiver Alpha',
        emergencyPhone: '9000000002'
      }
    });
    expect(pRes.statusCode).toBe(201);
    const patientId = pRes.json().patient.id as string;

    const mRes = await app.inject({
      method: 'POST',
      url: `/api/v1/patients/${patientId}/medicines`,
      headers: AUTH_A,
      payload: {
        name: 'Test Tab 500',
        remaining: 10,
        unitsPerDose: 0.5,
        start: '2026-12-01',
        expiry: '2027-12-01',
        times: ['08:00', '20:00'],
        instructions: 'after',
        doctor: 'Dr. Test',
        prescription: 'Half tablet after food'
      }
    });
    expect(mRes.statusCode).toBe(201);
    const medicineId = mRes.json().medicine.id as string;

    const dRes = await app.inject({
      method: 'POST',
      url: `/api/v1/patients/${patientId}/doses`,
      headers: AUTH_A,
      payload: {
        medicineId,
        scheduledDay: '2026-12-04',
        slot: '08:00',
        source: 'app'
      }
    });
    expect(dRes.statusCode).toBe(201);
    const doseId = dRes.json().dose.id as string;

    const rxRes = await app.inject({
      method: 'POST',
      url: `/api/v1/patients/${patientId}/prescriptions`,
      headers: AUTH_A,
      payload: {
        medicineId,
        name: 'rx-alpha.pdf',
        contentType: 'application/pdf',
        sizeBytes: 10240
      }
    });
    expect(rxRes.statusCode).toBe(201);
    const fileId = rxRes.json().prescription.id as string;
    expect(rxRes.json().prescription.storagePath).toContain('uid-user-a');

    // User B lists patients -> sees none of User A's patients
    const bListPatients = await app.inject({
      method: 'GET',
      url: '/api/v1/patients',
      headers: AUTH_B
    });
    expect(bListPatients.statusCode).toBe(200);
    expect(bListPatients.json().patients).toEqual([]);

    // User B tries every IDOR read/write/delete path against User A's IDs -> all 404
    const idorAttempts = [
      { method: 'GET' as const, url: `/api/v1/patients/${patientId}` },
      { method: 'PATCH' as const, url: `/api/v1/patients/${patientId}`, payload: { name: 'Hijacked' } },
      { method: 'DELETE' as const, url: `/api/v1/patients/${patientId}` },
      { method: 'GET' as const, url: `/api/v1/patients/${patientId}/medicines` },
      {
        method: 'POST' as const,
        url: `/api/v1/patients/${patientId}/medicines`,
        payload: {
          name: 'Injected',
          remaining: 5,
          unitsPerDose: 1,
          start: '2026-12-01',
          expiry: '2027-01-01',
          times: ['09:00']
        }
      },
      { method: 'GET' as const, url: `/api/v1/patients/${patientId}/medicines/${medicineId}` },
      {
        method: 'PATCH' as const,
        url: `/api/v1/patients/${patientId}/medicines/${medicineId}`,
        payload: { remaining: 999 }
      },
      { method: 'DELETE' as const, url: `/api/v1/patients/${patientId}/medicines/${medicineId}` },
      {
        method: 'POST' as const,
        url: `/api/v1/patients/${patientId}/medicines/${medicineId}/refill`,
        payload: { units: 20 }
      },
      { method: 'GET' as const, url: `/api/v1/patients/${patientId}/doses` },
      {
        method: 'POST' as const,
        url: `/api/v1/patients/${patientId}/doses`,
        payload: { medicineId, scheduledDay: '2026-12-04', slot: '20:00', source: 'app' }
      },
      { method: 'POST' as const, url: `/api/v1/patients/${patientId}/doses/${doseId}/undo` },
      { method: 'GET' as const, url: `/api/v1/patients/${patientId}/prescriptions` },
      {
        method: 'POST' as const,
        url: `/api/v1/patients/${patientId}/prescriptions`,
        payload: {
          medicineId,
          name: 'spoof.png',
          contentType: 'image/png',
          sizeBytes: 1024
        }
      },
      { method: 'GET' as const, url: `/api/v1/patients/${patientId}/prescriptions/${fileId}` },
      { method: 'DELETE' as const, url: `/api/v1/patients/${patientId}/prescriptions/${fileId}` }
    ];

    for (const attempt of idorAttempts) {
      const res = await app.inject({ ...attempt, headers: AUTH_B });
      expect(res.statusCode).toBe(404);
    }

    // Confirm User A's patient, medicine stock (9.5), dose, and prescription remain intact
    const verifyMed = await app.inject({
      method: 'GET',
      url: `/api/v1/patients/${patientId}/medicines/${medicineId}`,
      headers: AUTH_A
    });
    expect(verifyMed.statusCode).toBe(200);
    expect(verifyMed.json().medicine.remaining).toBe(9.5);

    const verifyRx = await app.inject({
      method: 'GET',
      url: `/api/v1/patients/${patientId}/prescriptions/${fileId}`,
      headers: AUTH_A
    });
    expect(verifyRx.statusCode).toBe(200);
    expect(verifyRx.json().prescription.name).toBe('rx-alpha.pdf');
  });
});
