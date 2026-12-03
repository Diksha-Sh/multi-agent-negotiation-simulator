import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  updateProfile,
  signInWithPopup,
  signInWithRedirect,
  sendPasswordResetEmail,
  signOut,
  onAuthStateChanged,
  setPersistence,
  browserLocalPersistence,
  browserSessionPersistence,
} from 'firebase/auth';

const API_BASE =
  import.meta.env.VITE_API_URL ||
  import.meta.env.VITE_BACKEND_URL ||
  'http://127.0.0.1:8000';

const REMEMBER_ME_KEY = 'negotiation_remember_me';
const USER_STORAGE_KEY = 'negotiation_user';

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || '',
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || '',
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || '',
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || '',
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || '',
  appId: import.meta.env.VITE_FIREBASE_APP_ID || '',
  measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID || '',
};

export const isFirebaseConfigured = () => {
  return Boolean(
    firebaseConfig.apiKey &&
      firebaseConfig.authDomain &&
      firebaseConfig.projectId
  );
};

const firebaseApp = isFirebaseConfigured()
  ? getApps().length
    ? getApp()
    : initializeApp(firebaseConfig)
  : null;

export const firebaseAuth = firebaseApp ? getAuth(firebaseApp) : null;

export function getRememberMe() {
  try {
    return localStorage.getItem(REMEMBER_ME_KEY) !== 'false';
  } catch {
    return true;
  }
}

export function setSessionPersistence(rememberMe = true) {
  try {
    localStorage.setItem(REMEMBER_ME_KEY, rememberMe ? 'true' : 'false');
    if (rememberMe) {
      sessionStorage.removeItem(USER_STORAGE_KEY);
    } else {
      localStorage.removeItem(USER_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

export function saveCachedUser(user, rememberMe = getRememberMe()) {
  try {
    const serialized = JSON.stringify(user);
    if (rememberMe) {
      localStorage.setItem(USER_STORAGE_KEY, serialized);
      sessionStorage.removeItem(USER_STORAGE_KEY);
    } else {
      sessionStorage.setItem(USER_STORAGE_KEY, serialized);
      localStorage.removeItem(USER_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

export function loadCachedUser() {
  try {
    const rememberMe = getRememberMe();
    const raw = rememberMe
      ? localStorage.getItem(USER_STORAGE_KEY) || sessionStorage.getItem(USER_STORAGE_KEY)
      : sessionStorage.getItem(USER_STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function clearCachedUser() {
  try {
    localStorage.removeItem(USER_STORAGE_KEY);
    sessionStorage.removeItem(USER_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

function mapFirebaseUser(fbUser, fallbackName = '') {
  if (!fbUser) return null;
  const email = fbUser.email || '';
  return {
    id: fbUser.uid,
    email,
    name:
      fbUser.displayName ||
      fallbackName ||
      (email ? email.split('@')[0] : 'User'),
    role: 'Simulation Architect',
    type: 'firebase',
  };
}

function formatFirebaseError(err, fallback) {
  const code = err?.code || '';
  const map = {
    'auth/invalid-email': 'Please enter a valid email address.',
    'auth/user-disabled': 'This account has been disabled.',
    'auth/user-not-found': 'No account found with this email address.',
    'auth/wrong-password': 'Invalid email or password.',
    'auth/invalid-credential': 'Invalid email or password.',
    'auth/email-already-in-use': 'An account with this email already exists.',
    'auth/weak-password': 'Password must contain at least 6 characters.',
    'auth/too-many-requests': 'Too many attempts. Please wait a moment and try again.',
    'auth/popup-closed-by-user': 'Google sign-in popup was closed before completing.',
    'auth/cancelled-popup-request': 'Google sign-in request was cancelled.',
    'auth/operation-not-allowed':
      'Enable this sign-in provider in Firebase Console -> Authentication -> Sign-in method.',
    'auth/unauthorized-domain':
      'This domain is not authorized. Add it in Firebase Console -> Authentication -> Settings -> Authorized domains.',
  };
  return map[code] || err?.message || fallback;
}

async function authApi(path, { method = 'GET', body } = {}) {
  const options = { method };
  if (body !== undefined) {
    options.headers = { 'Content-Type': 'application/json' };
    options.body = JSON.stringify(body);
  }
  const response = await fetch(`${API_BASE}${path}`, options);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.detail || response.statusText || 'Authentication request failed');
  }
  return data;
}

export async function signUpWithEmail(email, password, fullName = '', rememberMe = true) {
  setSessionPersistence(rememberMe);
  if (!isFirebaseConfigured() || !firebaseAuth) {
    try {
      const res = await authApi('/api/auth/signup', {
        method: 'POST',
        body: { email, password, full_name: fullName },
      });
      return { user: res.user, error: null };
    } catch (err) {
      return { user: null, error: err.message || 'Registration failed' };
    }
  }

  try {
    await setPersistence(
      firebaseAuth,
      rememberMe ? browserLocalPersistence : browserSessionPersistence
    );
    const cred = await createUserWithEmailAndPassword(firebaseAuth, email, password);
    const cleanName = fullName.trim();
    if (cleanName) {
      await updateProfile(cred.user, { displayName: cleanName });
    }
    return { user: mapFirebaseUser(cred.user, cleanName), error: null };
  } catch (err) {
    return { user: null, error: formatFirebaseError(err, 'Registration failed') };
  }
}

export async function signInWithEmail(email, password, rememberMe = true) {
  setSessionPersistence(rememberMe);
  if (!isFirebaseConfigured() || !firebaseAuth) {
    try {
      const res = await authApi('/api/auth/login', {
        method: 'POST',
        body: { email, password },
      });
      return { user: res.user, error: null };
    } catch (err) {
      return { user: null, error: err.message || 'Invalid email or password' };
    }
  }

  try {
    await setPersistence(
      firebaseAuth,
      rememberMe ? browserLocalPersistence : browserSessionPersistence
    );
    const cred = await signInWithEmailAndPassword(firebaseAuth, email, password);
    return { user: mapFirebaseUser(cred.user), error: null };
  } catch (err) {
    return { user: null, error: formatFirebaseError(err, 'Invalid email or password') };
  }
}

export async function signInWithGoogle(rememberMe = true) {
  setSessionPersistence(rememberMe);
  if (!isFirebaseConfigured() || !firebaseAuth) {
    return {
      user: null,
      error: 'Google sign-in requires Firebase Authentication to be configured.',
    };
  }

  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });

  try {
    await setPersistence(
      firebaseAuth,
      rememberMe ? browserLocalPersistence : browserSessionPersistence
    );
    const cred = await signInWithPopup(firebaseAuth, provider);
    return { user: mapFirebaseUser(cred.user), error: null };
  } catch (err) {
    if (err?.code === 'auth/popup-blocked') {
      await signInWithRedirect(firebaseAuth, provider);
      return { user: null, redirecting: true, error: null };
    }
    return {
      user: null,
      error: formatFirebaseError(err, 'Google sign-in failed.'),
    };
  }
}

export async function requestPasswordReset(email) {
  if (!isFirebaseConfigured() || !firebaseAuth) {
    return {
      sent: false,
      error: 'Password reset emails require Firebase Authentication to be configured.',
    };
  }

  try {
    await sendPasswordResetEmail(firebaseAuth, email);
    return { sent: true, error: null };
  } catch (err) {
    return {
      sent: false,
      error: formatFirebaseError(err, 'Could not send password reset email.'),
    };
  }
}

export async function signOutUser() {
  if (isFirebaseConfigured() && firebaseAuth) {
    try {
      await signOut(firebaseAuth);
    } catch (err) {
      console.warn('Firebase signout warning:', err);
    }
  }
}

export function onAuthStateChange(callback) {
  if (!isFirebaseConfigured() || !firebaseAuth) {
    return () => {};
  }

  let initialized = false;
  return onAuthStateChanged(firebaseAuth, (fbUser) => {
    if (fbUser) {
      const event = initialized ? 'SIGNED_IN' : 'INITIAL_SESSION';
      initialized = true;
      callback(event, mapFirebaseUser(fbUser));
    } else {
      const event = initialized ? 'SIGNED_OUT' : 'INITIAL_SESSION';
      initialized = true;
      callback(event, null);
    }
  });
}
