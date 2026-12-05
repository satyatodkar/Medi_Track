import type { FastifyInstance } from 'fastify';
import type { MediTrackStore } from '../store/types.js';

export function registerHealthRoutes(app: FastifyInstance, store: MediTrackStore): void {
  app.get('/healthz', async () => ({ status: 'ok' }));

  app.get('/readyz', async (_request, reply) => {
    try {
      await store.ping();
      return { status: 'ready' };
    } catch {
      return reply.status(503).send({ status: 'not_ready' });
    }
  });
}
