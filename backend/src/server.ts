import { buildApp } from './app.js';
import { FirebaseTokenVerifier } from './auth.js';
import { loadConfig } from './config.js';
import { initFirebase } from './firebase.js';
import { FirestoreDataStore } from './store/firestore-store.js';

async function main(): Promise<void> {
  const config = loadConfig();
  const firebase = initFirebase(config);
  const store = new FirestoreDataStore(firebase.firestore);
  const tokenVerifier = new FirebaseTokenVerifier(firebase.auth);

  const app = await buildApp({ config, tokenVerifier, store });

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    app.log.info({ signal }, 'Graceful shutdown initiated');
    const forceTimer = setTimeout(() => {
      app.log.error('Forced shutdown after timeout');
      process.exit(1);
    }, 10_000);
    forceTimer.unref();

    try {
      await app.close();
      await firebase.close();
      clearTimeout(forceTimer);
      process.exit(0);
    } catch {
      clearTimeout(forceTimer);
      process.exit(1);
    }
  };

  process.once('SIGTERM', () => void shutdown('SIGTERM'));
  process.once('SIGINT', () => void shutdown('SIGINT'));

  await app.listen({ host: config.host, port: config.port });
  app.log.info({ port: config.port }, 'MediTrack backend listening');
}

main().catch(error => {
  console.error(JSON.stringify({ level: 'fatal', msg: 'Startup failed', error: error instanceof Error ? error.message : String(error) }));
  process.exit(1);
});
