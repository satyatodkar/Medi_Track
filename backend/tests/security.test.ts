import { afterEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { buildLoggerOptions } from '../src/logger.js';
import { createTestContext } from './helpers.js';

const AUTH_A = { authorization: 'Bearer token-user-a' };

describe('Health, CORS, configuration, validation, and idempotency', () => {
  const appsToClose: Array<{ close: () => Promise<void> }> = [];

  afterEach(async () => {
    while (appsToClose.length) {
      await appsToClose.pop()?.close();
    }
  });

  it('exposes /healthz and /readyz accurately', async () => {
    const { app, store } = await createTestContext();
    appsToClose.push(app);

    const health = await app.inject({ method: 'GET', url: '/healthz' });
    expect(health.statusCode).toBe(200);
    expect(health.json()).toEqual({ status: 'ok' });

    const ready = await app.inject({ method: 'GET', url: '/readyz' });
    expect(ready.statusCode).toBe(200);
    expect(ready.json()).toEqual({ status: 'ready' });

    store.setHealthy(false);
    const notReady = await app.inject({ method: 'GET', url: '/readyz' });
    expect(notReady.statusCode).toBe(503);
    expect(notReady.json()).toEqual({ status: 'not_ready' });
  });

  it('enforces explicit CORS origin allowlist and rejects wildcards in config', async () => {
    expect(() =>
      loadConfig({
        NODE_ENV: 'production',
        CORS_ORIGINS: '*',
        FIREBASE_PROJECT_ID: 'proj'
      })
    ).toThrow(/wildcard/i);

    expect(() =>
      loadConfig({
        NODE_ENV: 'production',
        FIREBASE_PROJECT_ID: 'proj'
      })
    ).toThrow(/CORS_ORIGINS/i);

    const { app } = await createTestContext();
    appsToClose.push(app);

    const allowed = await app.inject({
      method: 'OPTIONS',
      url: '/healthz',
      headers: {
        origin: 'https://meditrack.example',
        'access-control-request-method': 'GET'
      }
    });
    expect(allowed.statusCode).toBe(204);
    expect(allowed.headers['access-control-allow-origin']).toBe('https://meditrack.example');

    const disallowed = await app.inject({
      method: 'GET',
      url: '/healthz',
      headers: { origin: 'https://evil.example' }
    });
    expect(disallowed.statusCode).toBe(403);
    expect(disallowed.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('enforces strict Zod validation, body size limit, and dose idempotency', async () => {
    const { app } = await createTestContext();
    appsToClose.push(app);

    // Body size limit check (> 4096 bytes in TEST_CONFIG)
    const oversized = await app.inject({
      method: 'POST',
      url: '/api/v1/patients',
      headers: AUTH_A,
      payload: {
        name: 'Test Patient',
        age: 30,
        phone: '+91 9000000001',
        extra: 'x'.repeat(5000)
      }
    });
    expect(oversized.statusCode).toBe(413);

    // Unknown field rejected by .strict()
    const unknownField = await app.inject({
      method: 'POST',
      url: '/api/v1/patients',
      headers: AUTH_A,
      payload: {
        name: 'Test Patient',
        age: 30,
        phone: '+91 9000000001',
        uid: 'spoofed-uid'
      }
    });
    expect(unknownField.statusCode).toBe(400);

    const patientRes = await app.inject({
      method: 'POST',
      url: '/api/v1/patients',
      headers: AUTH_A,
      payload: { name: 'Test Patient', age: 40, phone: '9000000001' }
    });
    const patientId = patientRes.json().patient.id as string;

    // Invalid calendar date & expiry < start rejected
    const badMedDate = await app.inject({
      method: 'POST',
      url: `/api/v1/patients/${patientId}/medicines`,
      headers: AUTH_A,
      payload: {
        name: 'Med',
        remaining: 1,
        unitsPerDose: 0.5,
        start: '2026-02-30',
        expiry: '2026-12-31',
        times: ['08:00']
      }
    });
    expect(badMedDate.statusCode).toBe(400);

    const dupTimes = await app.inject({
      method: 'POST',
      url: `/api/v1/patients/${patientId}/medicines`,
      headers: AUTH_A,
      payload: {
        name: 'Med',
        remaining: 1,
        unitsPerDose: 0.5,
        start: '2026-12-01',
        expiry: '2026-12-31',
        times: ['08:00', '08:00']
      }
    });
    expect(dupTimes.statusCode).toBe(400);

    // Create medicine with 1 unit remaining, 0.5 per dose
    const medRes = await app.inject({
      method: 'POST',
      url: `/api/v1/patients/${patientId}/medicines`,
      headers: AUTH_A,
      payload: {
        name: 'Half-Tab Med',
        remaining: 1,
        unitsPerDose: 0.5,
        start: '2026-12-01',
        expiry: '2027-01-01',
        times: ['08:00', '14:00', '20:00']
      }
    });
    expect(medRes.statusCode).toBe(201);
    const medicineId = medRes.json().medicine.id as string;

    // First dose succeeds (1 -> 0.5)
    const firstDose = await app.inject({
      method: 'POST',
      url: `/api/v1/patients/${patientId}/doses`,
      headers: AUTH_A,
      payload: { medicineId, scheduledDay: '2026-12-04', slot: '08:00' }
    });
    expect(firstDose.statusCode).toBe(201);
    expect(firstDose.json().dose.remainingAfter).toBe(0.5);
    const doseId = firstDose.json().dose.id as string;

    // Duplicate dose for same slot fails with 409 and does NOT double-decrement
    const duplicateDose = await app.inject({
      method: 'POST',
      url: `/api/v1/patients/${patientId}/doses`,
      headers: AUTH_A,
      payload: { medicineId, scheduledDay: '2026-12-04', slot: '08:00' }
    });
    expect(duplicateDose.statusCode).toBe(409);

    // Second slot decrements 0.5 -> 0
    const secondDose = await app.inject({
      method: 'POST',
      url: `/api/v1/patients/${patientId}/doses`,
      headers: AUTH_A,
      payload: { medicineId, scheduledDay: '2026-12-04', slot: '14:00' }
    });
    expect(secondDose.statusCode).toBe(201);
    expect(secondDose.json().dose.remainingAfter).toBe(0);

    // Third slot blocked with 409 OUT_OF_STOCK (clamped at 0, never negative)
    const outOfStock = await app.inject({
      method: 'POST',
      url: `/api/v1/patients/${patientId}/doses`,
      headers: AUTH_A,
      payload: { medicineId, scheduledDay: '2026-12-04', slot: '20:00' }
    });
    expect(outOfStock.statusCode).toBe(409);
    expect(outOfStock.json().error.code).toBe('OUT_OF_STOCK');

    // Undo first dose restores 0 -> 0.5
    const undo = await app.inject({
      method: 'POST',
      url: `/api/v1/patients/${patientId}/doses/${doseId}/undo`,
      headers: AUTH_A
    });
    expect(undo.statusCode).toBe(200);
    expect(undo.json().remaining).toBe(0.5);

    // Invalid prescription MIME type rejected
    const badMime = await app.inject({
      method: 'POST',
      url: `/api/v1/patients/${patientId}/prescriptions`,
      headers: AUTH_A,
      payload: {
        medicineId,
        name: 'bad.svg',
        contentType: 'image/svg+xml',
        sizeBytes: 512
      }
    });
    expect(badMime.statusCode).toBe(400);
  });

  it('strips query parameters from logged request URLs', () => {
    const logger = buildLoggerOptions({ logLevel: 'info' });
    const reqSerializer = logger.serializers?.req as (req: { method: string; url: string }) => {
      method: string;
      url: string;
    };
    const serialized = reqSerializer({ method: 'GET', url: '/api/v1/patients?phone=9999999999' });
    expect(serialized).toEqual({ method: 'GET', url: '/api/v1/patients' });
  });
});
