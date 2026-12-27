import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  browserLocalPersistence,
  browserPopupRedirectResolver,
  browserSessionPersistence,
  getAuth,
  GoogleAuthProvider,
  indexedDBLocalPersistence,
  initializeAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
} from 'firebase/auth';
import {
  doc,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';
import firebaseApp from '../Firebase.js';

const app = firebaseApp || (getApps().length ? getApp() : initializeApp(firebaseConfig));

let firestorePersistenceEnabled = false;

function createFirestoreClient() {
  try {
    if (typeof window !== 'undefined' && typeof indexedDB !== 'undefined') {
      const instance = initializeFirestore(
        app,
        {
          localCache: persistentLocalCache({
            tabManager: persistentMultipleTabManager(),
          }),
        },
        firebaseConfig.firestoreDatabaseId
      );
      firestorePersistenceEnabled = true;
      return instance;
    }
  } catch {
    // Already initialized or restricted environment; fall back cleanly to getFirestore
  }
  return getFirestore(app, firebaseConfig.firestoreDatabaseId);
}

function createAuthClient() {
  try {
    // Avoid attaching browserPopupRedirectResolver at startup: on mobile/Safari or nested
    // preview iframes, proactive _openIframe probes to /__/auth/iframe can time out with
    // auth/network-request-failed on boot. Pass the resolver only on explicit popup sign-in.
    return initializeAuth(app, {
      persistence: [
        indexedDBLocalPersistence,
        browserLocalPersistence,
        browserSessionPersistence,
      ],
    });
  } catch {
    return getAuth(app);
  }
}

// CRITICAL: Explicitly pass firebaseConfig.firestoreDatabaseId — never fall back to (default)
export const db = createFirestoreClient();
export const auth = createAuthClient();
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export function isFirestorePersistentCacheEnabled(): boolean {
  return firestorePersistenceEnabled;
}

export const signInUser = (email: string, password: string) =>
  signInWithEmailAndPassword(auth, email.trim(), password);

export const signInWithGoogle = () => {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return Promise.reject(
      Object.assign(new Error('You appear to be offline. Connect to the internet to sign in with Google.'), {
        code: 'auth/network-request-failed',
      })
    );
  }
  return signInWithPopup(auth, googleProvider, browserPopupRedirectResolver);
};

export const signOutUser = () => signOut(auth);

export { onAuthStateChanged };

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: Array<{
      providerId?: string | null;
      email?: string | null;
    }>;
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

let connectionTested = false;

export async function testFirestoreConnection(): Promise<void> {
  if (connectionTested) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  connectionTested = true;
  try {
    await getDocFromServer(doc(db, 'books_catalog', '_healthcheck'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

if (typeof window !== 'undefined' && navigator.onLine !== false) {
  void testFirestoreConnection();
}
