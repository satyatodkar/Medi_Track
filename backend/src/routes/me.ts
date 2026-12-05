import type { FastifyInstance } from 'fastify';
import { upsertUserSchema } from '../schemas.js';
import type { MediTrackStore } from '../store/types.js';

export function registerMeRoutes(app: FastifyInstance, store: MediTrackStore): void {
  app.get('/me', async request => {
    const user = await store.getUser(request.authUid);
    return { user };
  });

  app.put('/me', async request => {
    const input = upsertUserSchema.parse(request.body);
    const user = await store.upsertUser(request.authUid, input);
    return { user };
  });
}
