import { buildApp } from '../src/app.js';
import type { TokenVerifier } from '../src/auth.js';
import type { AppConfig } from '../src/config.js';
import { unauthorized } from '../src/errors.js';
import { MemoryDataStore } from '../src/store/memory-store.js';

export const TEST_CONFIG: AppConfig = {
  nodeEnv: 'test',
  host: '127.0.0.1',
  port: 8080,
  logLevel: 'silent',
  bodyLimitBytes: 4096,
  corsOrigins: ['https://meditrack.example'],
  firebaseProjectId: 'meditrack-test'
};

export const TOKENS: Record<string, string> = {
  'token-user-a': 'uid-user-a',
  'token-user-b': 'uid-user-b'
};

export const testTokenVerifier: TokenVerifier = {
  async verifyIdToken(token: string) {
    const uid = TOKENS[token];
    if (!uid) throw unauthorized('Invalid test token.');
    return { uid };
  }
};

export async function createTestContext(config: AppConfig = TEST_CONFIG) {
  const store = new MemoryDataStore();
  const app = await buildApp({
    config,
    tokenVerifier: testTokenVerifier,
    store,
    enableLogger: false
  });
  return { app, store };
}
