import type { FastifyInstance } from 'fastify';
import { patientCreateSchema, patientParamsSchema, patientUpdateSchema } from '../schemas.js';
import type { MediTrackStore } from '../store/types.js';

export function registerPatientRoutes(app: FastifyInstance, store: MediTrackStore): void {
  app.get('/patients', async request => {
    const patients = await store.listPatients(request.authUid);
    return { patients };
  });

  app.post('/patients', async (request, reply) => {
    const input = patientCreateSchema.parse(request.body);
    const patient = await store.createPatient(request.authUid, input);
    return reply.status(201).send({ patient });
  });

  app.get('/patients/:patientId', async request => {
    const { patientId } = patientParamsSchema.parse(request.params);
    const patient = await store.getPatient(request.authUid, patientId);
    return { patient };
  });

  app.patch('/patients/:patientId', async request => {
    const { patientId } = patientParamsSchema.parse(request.params);
    const input = patientUpdateSchema.parse(request.body);
    const patient = await store.updatePatient(request.authUid, patientId, input);
    return { patient };
  });

  app.delete('/patients/:patientId', async (request, reply) => {
    const { patientId } = patientParamsSchema.parse(request.params);
    await store.deletePatient(request.authUid, patientId);
    return reply.status(204).send();
  });
}
