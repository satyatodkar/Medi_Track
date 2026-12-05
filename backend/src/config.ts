import { z } from 'zod';

const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;

function parseCorsOrigins(raw: string): string[] {
  const parts = raw
    .split(',')
    .map(item => item.trim())
    .filter(Boolean);

  if (parts.length === 0) {
    throw new Error('CORS_ORIGINS must specify at least one explicit origin.');
  }

  const origins: string[] = [];
  for (const part of parts) {
    if (part === '*' || part.includes('*')) {
      throw new Error('CORS_ORIGINS must not contain wildcards (*).');
    }
    let parsed: URL;
    try {
      parsed = new URL(part);
    } catch {
      throw new Error(`Invalid origin in CORS_ORIGINS: ${part}`);
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error(`Unsupported CORS_ORIGINS protocol: ${parsed.protocol}`);
    }
    if (parsed.origin !== part && `${parsed.origin}/` !== part) {
      throw new Error(`CORS_ORIGINS entries must be bare origins without paths: ${part}`);
    }
    origins.push(parsed.origin);
  }
  return [...new Set(origins)];
}

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().trim().min(1).default('0.0.0.0'),
  PORT: z.coerce.number().int().min(1).max(65535).default(8080),
  LOG_LEVEL: z.enum(LOG_LEVELS).default('info'),
  BODY_LIMIT_BYTES: z.coerce.number().int().min(1024).max(1048576).default(65536),
  CORS_ORIGINS: z.string().trim().optional(),
  FIREBASE_PROJECT_ID: z.string().trim().min(1).optional()
});

export interface AppConfig {
  nodeEnv: 'development' | 'test' | 'production';
  host: string;
  port: number;
  logLevel: (typeof LOG_LEVELS)[number];
  bodyLimitBytes: number;
  corsOrigins: string[];
  firebaseProjectId?: string;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.parse(env);
  const rawOrigins = parsed.CORS_ORIGINS ?? (parsed.NODE_ENV === 'production' ? '' : 'http://localhost:5173');
  const corsOrigins = parseCorsOrigins(rawOrigins);

  if (parsed.NODE_ENV === 'production' && !parsed.FIREBASE_PROJECT_ID) {
    throw new Error('FIREBASE_PROJECT_ID is required in production.');
  }

  return {
    nodeEnv: parsed.NODE_ENV,
    host: parsed.HOST,
    port: parsed.PORT,
    logLevel: parsed.LOG_LEVEL,
    bodyLimitBytes: parsed.BODY_LIMIT_BYTES,
    corsOrigins,
    firebaseProjectId: parsed.FIREBASE_PROJECT_ID
  };
}
