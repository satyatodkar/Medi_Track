import type { FastifyInstance } from 'fastify';
import {
  doseParamsSchema,
  listDosesQuerySchema,
  patientParamsSchema,
  recordDoseSchema
} from '../schemas.js';
import type { MediTrackStore } from '../store/types.js';

export function registerDoseRoutes(app: FastifyInstance, store: MediTrackStore): void {
  app.get('/patients/:patientId/doses', async request => {
    const { patientId } = patientParamsSchema.parse(request.params);
    const query = listDosesQuerySchema.parse(request.query);
    const doses = await store.listDoses(request.authUid, patientId, query);
    return { doses };
  });

  app.post('/patients/:patientId/doses', async (request, reply) => {
    const { patientId } = patientParamsSchema.parse(request.params);
    const input = recordDoseSchema.parse(request.body);
    const dose = await store.recordDose(request.authUid, patientId, input);
    return reply.status(201).send({ dose });
  });

  app.post('/patients/:patientId/doses/:doseId/undo', async request => {
    const { patientId, doseId } = doseParamsSchema.parse(request.params);
    const result = await store.undoDose(request.authUid, patientId, doseId);
    return { undone: true, ...result };
  });
}
