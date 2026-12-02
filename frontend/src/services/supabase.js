import { createClient } from '@supabase/supabase-js';

const API_BASE =
  import.meta.env.VITE_API_URL ||
  import.meta.env.VITE_BACKEND_URL ||
  'http://127.0.0.1:8000';
const supabaseUrl = import.meta.env.VITE_SUPABASE_URL || '';
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY || '';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (value) => UUID_RE.test(String(value || '').trim());
const REMEMBER_ME_KEY = 'negotiation_remember_me';
const USER_STORAGE_KEY = 'negotiation_user';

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

const authStorage = {
  getItem(key) {
    try {
      if (getRememberMe()) {
        return localStorage.getItem(key) ?? sessionStorage.getItem(key);
      }
      return sessionStorage.getItem(key);
    } catch {
      return null;
    }
  },
  setItem(key, value) {
    try {
      if (getRememberMe()) {
        localStorage.setItem(key, value);
        sessionStorage.removeItem(key);
      } else {
        sessionStorage.setItem(key, value);
        localStorage.removeItem(key);
      }
    } catch {
      // ignore storage errors
    }
  },
  removeItem(key) {
    try {
      localStorage.removeItem(key);
      sessionStorage.removeItem(key);
    } catch {
      // ignore storage errors
    }
  },
};

/**
 * Checks whether valid Supabase cloud credentials have been configured.
 */
export const isSupabaseConfigured = () => {
  return (
    typeof supabaseUrl === 'string' &&
    supabaseUrl.trim().length > 0 &&
    !supabaseUrl.includes('your-project-id') &&
    typeof supabaseAnonKey === 'string' &&
    supabaseAnonKey.trim().length > 0 &&
    !supabaseAnonKey.includes('your-anon-key')
  );
};

export const supabase = isSupabaseConfigured()
  ? createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        storage: authStorage,
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: true,
      },
    })
  : null;

const LOCAL_HISTORY_KEY = 'negotiation_simulations_history';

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

// ── Authentication Helpers ──────────────────────────────────────────────────

function mapSupabaseUser(supaUser, fallbackEmail = '') {
  if (!supaUser) return null;
  const email = supaUser.email || fallbackEmail;
  return {
    id: supaUser.id,
    email,
    name:
      supaUser.user_metadata?.full_name ||
      supaUser.user_metadata?.name ||
      (email ? email.split('@')[0] : 'User'),
    role: 'Simulation Architect',
    type: 'supabase',
  };
}

export async function signUpWithEmail(email, password, fullName = '', rememberMe = true) {
  setSessionPersistence(rememberMe);
  if (!isSupabaseConfigured() || !supabase) {
    try {
      const res = await authApi('/api/auth/signup', {
        method: 'POST',
        body: { email, password, full_name: fullName },
      });
      return { user: res.user, session: { provider: 'sqlite' }, error: null, isMock: false };
    } catch (err) {
      return { user: null, session: null, error: err.message || 'Registration failed' };
    }
  }

  try {
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        data: {
          full_name: fullName,
          name: fullName || email.split('@')[0],
        },
      },
    });

    if (error) throw error;

    const user = mapSupabaseUser(data.user, email);

    return { user, session: data.session, error: null, isMock: false };
  } catch (err) {
    return { user: null, session: null, error: err.message || 'Registration failed' };
  }
}

export async function signInWithEmail(email, password, rememberMe = true) {
  setSessionPersistence(rememberMe);
  if (!isSupabaseConfigured() || !supabase) {
    try {
      const res = await authApi('/api/auth/login', {
        method: 'POST',
        body: { email, password },
      });
      return { user: res.user, session: { provider: 'sqlite' }, error: null, isMock: false };
    } catch (err) {
      return { user: null, session: null, error: err.message || 'Invalid email or password' };
    }
  }

  try {
    const { data, error } = await supabase.auth.signInWithPassword({
      email,
      password,
    });

    if (error) throw error;

    const user = mapSupabaseUser(data.user, email);

    return { user, session: data.session, error: null, isMock: false };
  } catch (err) {
    return { user: null, session: null, error: err.message || 'Invalid email or password' };
  }
}

export async function signInWithGoogle(rememberMe = true) {
  setSessionPersistence(rememberMe);
  if (!isSupabaseConfigured() || !supabase) {
    return {
      url: null,
      error: 'Google OAuth requires Supabase Cloud Authentication to be configured.',
    };
  }

  try {
    const { data, error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: window.location.origin,
      },
    });
    if (error) throw error;
    return { url: data?.url || null, error: null };
  } catch (err) {
    return {
      url: null,
      error: err.message || 'Google sign-in failed. Ensure Google provider is enabled in Supabase.',
    };
  }
}

export async function requestPasswordReset(email) {
  if (!isSupabaseConfigured() || !supabase) {
    return {
      sent: false,
      error: 'Password reset emails require Supabase Cloud Authentication to be configured.',
    };
  }

  try {
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: window.location.origin,
    });
    if (error) throw error;
    return { sent: true, error: null };
  } catch (err) {
    return { sent: false, error: err.message || 'Could not send password reset email.' };
  }
}

export async function updateUserPassword(newPassword) {
  if (!isSupabaseConfigured() || !supabase) {
    return {
      user: null,
      error: 'Password update requires Supabase Cloud Authentication.',
    };
  }

  try {
    const { data, error } = await supabase.auth.updateUser({
      password: newPassword,
    });
    if (error) throw error;
    return { user: mapSupabaseUser(data.user), error: null };
  } catch (err) {
    return { user: null, error: err.message || 'Could not update password.' };
  }
}

export async function signOutUser() {
  if (isSupabaseConfigured() && supabase) {
    try {
      await supabase.auth.signOut();
    } catch (err) {
      console.warn('Supabase signout warning:', err);
    }
  }
}

export async function getCurrentUser() {
  if (!isSupabaseConfigured() || !supabase) return null;

  try {
    const {
      data: { session },
    } = await supabase.auth.getSession();

    if (!session?.user) return null;

    return {
      id: session.user.id,
      email: session.user.email,
      name: session.user.user_metadata?.full_name || session.user.user_metadata?.name || session.user.email.split('@')[0],
      role: 'Simulation Architect',
      type: 'supabase',
    };
  } catch {
    return null;
  }
}

export function onAuthStateChange(callback) {
  if (!isSupabaseConfigured() || !supabase) {
    return () => {};
  }

  const {
    data: { subscription },
  } = supabase.auth.onAuthStateChange(async (event, session) => {
    if (session?.user) {
      const user = {
        id: session.user.id,
        email: session.user.email,
        name: session.user.user_metadata?.full_name || session.user.user_metadata?.name || session.user.email.split('@')[0],
        role: 'Simulation Architect',
        type: 'supabase',
      };
      callback(event, user);
    } else {
      callback(event, null);
    }
  });

  return () => {
    subscription?.unsubscribe();
  };
}

// ── Simulation History Helpers ──────────────────────────────────────────────

export async function saveSimulationRecord({
  userId = null,
  scenarioId,
  scenarioTitle,
  status,
  winner = null,
  totalRounds,
  totalTurns,
  config,
  turns,
  deadlockEvent = null,
}) {
  config = deadlockEvent ? { ...(config || {}), deadlock_event: deadlockEvent } : config;
  const newRecord = {
    id: `sim-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
    user_id: userId,
    scenario_id: scenarioId,
    scenario_title: scenarioTitle,
    status,
    winner,
    total_rounds: Number(totalRounds) || 0,
    total_turns: Number(totalTurns) || 0,
    config,
    turns,
    deadlock_event: deadlockEvent,
    created_at: new Date().toISOString(),
  };

  try {
    const local = JSON.parse(localStorage.getItem(LOCAL_HISTORY_KEY) || '[]');
    local.unshift(newRecord);
    localStorage.setItem(LOCAL_HISTORY_KEY, JSON.stringify(local.slice(0, 50)));
  } catch (err) {
    console.warn('Local history cache error:', err);
  }

  if (isSupabaseConfigured() && supabase) {
    try {
      const storedConfig =
        userId && !isUuid(userId)
          ? { ...(config || {}), owner_id: userId }
          : config;
      const dbPayload = {
        scenario_id: scenarioId,
        scenario_title: scenarioTitle,
        status,
        winner,
        total_rounds: Number(totalRounds) || 0,
        total_turns: Number(totalTurns) || 0,
        config: storedConfig,
        turns,
      };
      if (isUuid(userId)) dbPayload.user_id = userId;

      const { data, error } = await supabase
        .from('simulations')
        .insert(dbPayload)
        .select()
        .single();

      if (!error) {
        return { data: data || newRecord, error: null, isLocal: false };
      }
    } catch (err) {
      console.warn('Failed to save to Supabase:', err);
    }
  } else {
    try {
      const res = await authApi('/api/auth/simulations', {
        method: 'POST',
        body: newRecord,
      });
      return { data: res.data || newRecord, error: null, isLocal: false };
    } catch (err) {
      console.warn('SQLite simulation save warning:', err);
    }
  }

  return { data: newRecord, error: null, isLocal: true };
}

export async function fetchUserSimulations(userId = null) {
  if (isSupabaseConfigured() && supabase) {
    try {
      let query = supabase
        .from('simulations')
        .select('*')
        .order('created_at', { ascending: false });
      if (isUuid(userId)) query = query.eq('user_id', userId);
      const { data, error } = await query;
      if (!error && Array.isArray(data)) {
        const filtered =
          userId && !isUuid(userId)
            ? data.filter((row) => !row?.config?.owner_id || row.config.owner_id === userId)
            : data;
        return { data: filtered, error: null, source: 'supabase' };
      }
    } catch (err) {
      console.warn('Supabase query failed:', err);
    }
  } else {
    try {
      const query = userId ? `?user_id=${encodeURIComponent(userId)}` : '';
      const res = await authApi(`/api/auth/simulations${query}`);
      if (Array.isArray(res.data) && res.data.length > 0) {
        return { data: res.data, error: null, source: 'sqlite' };
      }
    } catch (err) {
      console.warn('SQLite simulation fetch warning:', err);
    }
  }

  try {
    const local = JSON.parse(localStorage.getItem(LOCAL_HISTORY_KEY) || '[]');
    return { data: local, error: null, source: 'local' };
  } catch {
    return { data: [], error: null, source: 'local' };
  }
}

export async function deleteSimulationRecord(simulationId, userId = null) {
  try {
    const local = JSON.parse(localStorage.getItem(LOCAL_HISTORY_KEY) || '[]');
    const filtered = local.filter((item) => item.id !== simulationId);
    localStorage.setItem(LOCAL_HISTORY_KEY, JSON.stringify(filtered));
  } catch {
    // ignore
  }

  if (isSupabaseConfigured() && supabase) {
    try {
      let query = supabase.from('simulations').delete().eq('id', simulationId);
      if (isUuid(userId)) query = query.eq('user_id', userId);
      await query;
    } catch (err) {
      console.warn('Supabase delete error:', err);
    }
  } else {
    try {
      const userParam = userId ? `?user_id=${encodeURIComponent(userId)}` : '';
      await authApi(`/api/auth/simulations/${encodeURIComponent(simulationId)}${userParam}`, {
        method: 'DELETE',
      });
    } catch (err) {
      console.warn('SQLite simulation delete warning:', err);
    }
  }

  return true;
}
