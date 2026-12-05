import type { FastifyLoggerOptions, FastifyRequest } from 'fastify';
import type { PinoLoggerOptions } from 'fastify/types/logger.js';
import type { AppConfig } from './config.js';

/** Strip query parameters from logged URLs so user identifiers or search terms never reach logs. */
function safePath(url: string | undefined): string {
  if (!url) return '/';
  const queryIndex = url.indexOf('?');
  return queryIndex >= 0 ? url.slice(0, queryIndex) : url;
}

export function buildLoggerOptions(config: Pick<AppConfig, 'logLevel'>): FastifyLoggerOptions & PinoLoggerOptions {
  return {
    level: config.logLevel,
    redact: {
      paths: [
        'req.headers.authorization',
        'req.headers.cookie',
        'req.headers["x-api-key"]',
        '*.token',
        '*.idToken',
        '*.fcmToken',
        '*.password',
        '*.phone',
        '*.emergencyPhone',
        '*.name',
        '*.patientName',
        '*.emergencyName',
        '*.prescription',
        '*.doctor'
      ],
      censor: '[REDACTED]'
    },
    serializers: {
      req(request: FastifyRequest) {
        return {
          method: request.method,
          url: safePath(request.url)
        };
      },
      res(reply: { statusCode?: number }) {
        return {
          statusCode: reply.statusCode
        };
      }
    }
  };
}
