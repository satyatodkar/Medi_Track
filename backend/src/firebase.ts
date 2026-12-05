import { initializeApp, getApps, deleteApp, type App } from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import type { AppConfig } from './config.js';

export interface FirebaseContext {
  app: App;
  auth: Auth;
  firestore: Firestore;
  close(): Promise<void>;
}

export function initFirebase(config: Pick<AppConfig, 'firebaseProjectId'>): FirebaseContext {
  const existing = getApps()[0];
  const app =
    existing ??
    initializeApp(config.firebaseProjectId ? { projectId: config.firebaseProjectId } : undefined);

  const auth = getAuth(app);
  const firestore = getFirestore(app);
  firestore.settings({ ignoreUndefinedProperties: true });

  return {
    app,
    auth,
    firestore,
    async close() {
      await deleteApp(app);
    }
  };
}
