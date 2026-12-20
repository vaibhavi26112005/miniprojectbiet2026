import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  sendPasswordResetEmail,
  sendEmailVerification,
  updateProfile,
} from 'firebase/auth';
import { getFirestore, doc, getDocFromServer } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const googleAuthProvider = new GoogleAuthProvider();
googleAuthProvider.setCustomParameters({ prompt: 'select_account' });

export const signInWithGoogle = () => signInWithPopup(auth, googleAuthProvider);
export const logOut = () => signOut(auth);

export async function registerWithEmail(email: string, password: string, displayName: string) {
  const cred = await createUserWithEmailAndPassword(auth, email, password);
  if (displayName) {
    await updateProfile(cred.user, { displayName });
  }
  await sendEmailVerification(cred.user);
  return cred;
}

export const loginWithEmail = (email: string, password: string) =>
  signInWithEmailAndPassword(auth, email, password);

export const resetPasswordEmail = (email: string) => sendPasswordResetEmail(auth, email);

export const resendVerificationEmail = async () => {
  if (auth.currentUser) {
    await sendEmailVerification(auth.currentUser);
  }
};

export const reloadCurrentUser = async () => {
  if (!auth.currentUser) return null;
  await auth.currentUser.reload();
  return auth.currentUser;
};

export function formatAuthError(err: unknown): { message: string; isCancelled?: boolean } {
  const raw = err instanceof Error ? err.message : String(err || '');
  const code = (err as { code?: string } | null)?.code || '';

  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request' || raw.includes('popup-closed-by-user')) {
    return { message: '', isCancelled: true };
  }
  if (code === 'auth/popup-blocked' || raw.includes('popup-blocked')) {
    return { message: 'Your browser blocked the sign-in popup. Please allow popups for this site and try again.' };
  }
  if (code === 'auth/operation-not-allowed' || raw.includes('operation-not-allowed')) {
    return {
      message:
        'Email/Password sign-in is not enabled yet for this project. Use "Continue with Google" above for instant one-click access.',
    };
  }
  if (
    code === 'auth/invalid-credential' ||
    code === 'auth/wrong-password' ||
    code === 'auth/user-not-found' ||
    raw.includes('invalid-credential')
  ) {
    return { message: 'Incorrect email or password. Double-check your credentials or reset your password.' };
  }
  if (code === 'auth/email-already-in-use' || raw.includes('email-already-in-use')) {
    return { message: 'An account with this email already exists. Switch to Sign In or continue with Google.' };
  }
  if (code === 'auth/weak-password' || raw.includes('weak-password')) {
    return { message: 'Please choose a stronger password (at least 6 characters).' };
  }
  if (code === 'auth/too-many-requests' || raw.includes('too-many-requests')) {
    return { message: 'Too many attempts. Please wait a moment or sign in with Google.' };
  }
  if (code === 'auth/network-request-failed' || raw.includes('network-request-failed')) {
    return { message: 'Network connection interrupted. Check your internet connection and retry.' };
  }
  if (code === 'auth/invalid-email' || raw.includes('invalid-email')) {
    return { message: 'Please enter a valid email address.' };
  }
  return { message: raw.replace(/^Firebase:\s*/i, '').replace(/\s*\(auth\/[^)]+\)\.?/g, '').trim() || 'Authentication failed. Please try again.' };
}

export async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
testConnection();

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
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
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
