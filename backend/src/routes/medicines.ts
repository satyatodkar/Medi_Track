import type { FastifyInstance } from 'fastify';
import {
  medicineCreateSchema,
  medicineParamsSchema,
  medicineUpdateSchema,
  patientParamsSchema,
  refillMedicineSchema
} from '../schemas.js';
import type { MediTrackStore } from '../store/types.js';

export function registerMedicineRoutes(app: FastifyInstance, store: MediTrackStore): void {
  app.get('/patients/:patientId/medicines', async request => {
    const { patientId } = patientParamsSchema.parse(request.params);
    const medicines = await store.listMedicines(request.authUid, patientId);
    return { medicines };
  });

  app.post('/patients/:patientId/medicines', async (request, reply) => {
    const { patientId } = patientParamsSchema.parse(request.params);
    const input = medicineCreateSchema.parse(request.body);
    const medicine = await store.createMedicine(request.authUid, patientId, input);
    return reply.status(201).send({ medicine });
  });

  app.get('/patients/:patientId/medicines/:medicineId', async request => {
    const { patientId, medicineId } = medicineParamsSchema.parse(request.params);
    const medicine = await store.getMedicine(request.authUid, patientId, medicineId);
    return { medicine };
  });

  app.patch('/patients/:patientId/medicines/:medicineId', async request => {
    const { patientId, medicineId } = medicineParamsSchema.parse(request.params);
    const input = medicineUpdateSchema.parse(request.body);
    const medicine = await store.updateMedicine(request.authUid, patientId, medicineId, input);
    return { medicine };
  });

  app.delete('/patients/:patientId/medicines/:medicineId', async (request, reply) => {
    const { patientId, medicineId } = medicineParamsSchema.parse(request.params);
    await store.deleteMedicine(request.authUid, patientId, medicineId);
    return reply.status(204).send();
  });

  app.post('/patients/:patientId/medicines/:medicineId/refill', async (request, reply) => {
    const { patientId, medicineId } = medicineParamsSchema.parse(request.params);
    const input = refillMedicineSchema.parse(request.body);
    const refill = await store.refillMedicine(request.authUid, patientId, medicineId, input);
    return reply.status(201).send({ refill });
  });
}
