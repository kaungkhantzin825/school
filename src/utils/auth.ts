export interface StoredUser {
  id: number;
  name: string;
  email: string;
  role: 'super_admin' | 'university_admin' | 'verifier';
  university_id?: number | null;
  university?: { id: number; name: string; location: string } | null;
}

/**
 * Sessions live in localStorage when "Remember me" is ticked and in
 * sessionStorage otherwise, so an unticked sign-in ends when the browser
 * closes — which matters on the shared machines these portals run on.
 */
const stores = () => [localStorage, sessionStorage];

const readKey = (key: string): string | null => {
  for (const store of stores()) {
    try {
      const value = store.getItem(key);
      if (value) return value;
    } catch {
      /* storage can throw in private mode */
    }
  }
  return null;
};

/** Reads the cached user, tolerating a corrupted stored value. */
export const getStoredUser = (): StoredUser | null => {
  try {
    return JSON.parse(readKey('user') || 'null');
  } catch {
    return null;
  }
};

export const getToken = () => readKey('auth_token');

/** The server's limits for this sign-in (see GET /api/session). */
export interface SessionMeta {
  idle_minutes: number;        // 0 = no idle timeout
  expires_at: string | null;   // hard cap, ISO time
}

const DEFAULT_IDLE_MINUTES = 30;

const normaliseMeta = (raw: any): SessionMeta => ({
  idle_minutes: Number.isFinite(Number(raw?.idle_minutes)) ? Number(raw.idle_minutes) : DEFAULT_IDLE_MINUTES,
  expires_at: typeof raw?.expires_at === 'string' ? raw.expires_at : null,
});

export const setSession = (
  token: string,
  user: unknown,
  remember: boolean,
  session?: Partial<SessionMeta> | null,
) => {
  clearSession();
  const store = remember ? localStorage : sessionStorage;
  try {
    store.setItem('auth_token', token);
    store.setItem('user', JSON.stringify(user));
    store.setItem('session_meta', JSON.stringify(normaliseMeta(session)));
  } catch {
    /* ignore quota/private-mode failures */
  }
  markActivity();
};

/** Limits for the current sign-in. Sessions from before this existed get the default. */
export const getSessionMeta = (): SessionMeta => {
  try {
    return normaliseMeta(JSON.parse(readKey('session_meta') || 'null'));
  } catch {
    return normaliseMeta(null);
  }
};

export const saveSessionMeta = (meta: Partial<SessionMeta>) => {
  const store = localStorage.getItem('auth_token') ? localStorage : sessionStorage;
  try {
    store.setItem('session_meta', JSON.stringify(normaliseMeta(meta)));
  } catch {
    /* ignore */
  }
};

/*
 * Last user activity, shared by every open tab (localStorage), so working in
 * one tab keeps the others from timing out. A timestamp only — nothing secret.
 */
const ACTIVITY_KEY = 'acvr_last_activity';

export const markActivity = () => {
  try {
    localStorage.setItem(ACTIVITY_KEY, String(Date.now()));
  } catch {
    /* ignore */
  }
};

export const lastActivity = (): number => {
  try {
    const value = Number(localStorage.getItem(ACTIVITY_KEY));
    if (Number.isFinite(value) && value > 0) return value;
  } catch {
    /* ignore */
  }
  markActivity();
  return Date.now();
};

export const isAuthenticated = (): boolean => !!getToken() && !!getStoredUser();

/** Where a given role belongs after signing in. */
export const homeRouteForRole = (role?: string) => {
  if (role === 'super_admin') return '/superadmin/admin';
  if (role === 'verifier') return '/verifier/dashboard';
  return '/user/admin';
};

/**
 * Updates the cached user in whichever store currently holds the session,
 * so a "Remember me = off" session isn't silently promoted to a permanent one.
 */
export const persistUser = (user: unknown) => {
  const store = localStorage.getItem('auth_token') ? localStorage : sessionStorage;
  try {
    store.setItem('user', JSON.stringify(user));
  } catch {
    /* ignore */
  }
};

export const clearSession = () => {
  for (const store of stores()) {
    try {
      store.removeItem('auth_token');
      store.removeItem('user');
      store.removeItem('session_meta');
    } catch {
      /* ignore */
    }
  }
};
