import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import { ZodError } from 'zod';
import { buildAuthPreHandler, type TokenVerifier } from './auth.js';
import type { AppConfig } from './config.js';
import { AppError } from './errors.js';
import { buildLoggerOptions } from './logger.js';
import { registerDoseRoutes } from './routes/doses.js';
import { registerHealthRoutes } from './routes/health.js';
import { registerMeRoutes } from './routes/me.js';
import { registerMedicineRoutes } from './routes/medicines.js';
import { registerPatientRoutes } from './routes/patients.js';
import { registerPrescriptionRoutes } from './routes/prescriptions.js';
import type { MediTrackStore } from './store/types.js';

export interface BuildAppOptions {
  config: AppConfig;
  tokenVerifier: TokenVerifier;
  store: MediTrackStore;
  enableLogger?: boolean;
}

export async function buildApp(options: BuildAppOptions): Promise<FastifyInstance> {
  const { config, tokenVerifier, store, enableLogger = true } = options;

  const app = Fastify({
    logger: enableLogger ? buildLoggerOptions(config) : false,
    bodyLimit: config.bodyLimitBytes
  });

  const allowedOrigins = new Set(config.corsOrigins);
  await app.register(cors, {
    origin(origin, callback) {
      if (!origin) {
        callback(null, false);
        return;
      }
      if (allowedOrigins.has(origin)) {
        callback(null, origin);
        return;
      }
      callback(new AppError(403, 'CORS_FORBIDDEN', 'Origin not allowed.'), false);
    },
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Authorization', 'Content-Type'],
    credentials: false,
    maxAge: 600
  });

  app.addHook('onSend', async (_request, reply, payload) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('Cache-Control', 'no-store');
    return payload;
  });

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof AppError) {
      return reply.status(error.statusCode).send({
        error: { code: error.code, message: error.message }
      });
    }

    if (error instanceof ZodError) {
      return reply.status(400).send({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid request input.',
          issues: error.issues.map(issue => ({
            path: issue.path.join('.'),
            message: issue.message
          }))
        }
      });
    }

    const fastifyError = error as { statusCode?: number; code?: string };
    if (fastifyError.code === 'FST_ERR_CTP_BODY_TOO_LARGE' || fastifyError.statusCode === 413) {
      return reply.status(413).send({
        error: { code: 'PAYLOAD_TOO_LARGE', message: 'Request body exceeds maximum allowed size.' }
      });
    }
    if (fastifyError.statusCode === 400) {
      return reply.status(400).send({
        error: { code: 'BAD_REQUEST', message: 'Malformed request body.' }
      });
    }

    request.log.error({ code: fastifyError.code ?? 'INTERNAL_ERROR' }, 'Unhandled request error');
    return reply.status(500).send({
      error: { code: 'INTERNAL_ERROR', message: 'Internal server error.' }
    });
  });

  registerHealthRoutes(app, store);

  await app.register(
    async api => {
      api.addHook('preHandler', buildAuthPreHandler(tokenVerifier));
      registerMeRoutes(api, store);
      registerPatientRoutes(api, store);
      registerMedicineRoutes(api, store);
      registerDoseRoutes(api, store);
      registerPrescriptionRoutes(api, store);
    },
    { prefix: '/api/v1' }
  );

  return app;
}
