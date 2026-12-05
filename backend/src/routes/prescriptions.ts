import type { FastifyInstance } from 'fastify';
import { patientParamsSchema, prescriptionCreateSchema, prescriptionParamsSchema } from '../schemas.js';
import type { MediTrackStore } from '../store/types.js';

export function registerPrescriptionRoutes(app: FastifyInstance, store: MediTrackStore): void {
  app.get('/patients/:patientId/prescriptions', async request => {
    const { patientId } = patientParamsSchema.parse(request.params);
    const prescriptions = await store.listPrescriptions(request.authUid, patientId);
    return { prescriptions };
  });

  app.post('/patients/:patientId/prescriptions', async (request, reply) => {
    const { patientId } = patientParamsSchema.parse(request.params);
    const input = prescriptionCreateSchema.parse(request.body);
    const prescription = await store.createPrescription(request.authUid, patientId, input);
    return reply.status(201).send({ prescription });
  });

  app.get('/patients/:patientId/prescriptions/:fileId', async request => {
    const { patientId, fileId } = prescriptionParamsSchema.parse(request.params);
    const prescription = await store.getPrescription(request.authUid, patientId, fileId);
    return { prescription };
  });

  app.delete('/patients/:patientId/prescriptions/:fileId', async (request, reply) => {
    const { patientId, fileId } = prescriptionParamsSchema.parse(request.params);
    await store.deletePrescription(request.authUid, patientId, fileId);
    return reply.status(204).send();
  });
}
