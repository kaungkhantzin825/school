import { authAPI } from '../services/api';
import { clearSession, getToken } from './auth';

/**
 * Sign out properly: forget the session here AND revoke the token on the
 * server (the dashboards used to only clear the browser, leaving the token
 * valid until it expired).
 *
 * The user is never made to wait for the server: on a slow connection,
 * awaiting the revoke made the Sign Out button look dead for seconds. The
 * local session goes first; the revoke carries its own copy of the token and
 * finishes in the background — a failure (offline, already expired) is fine.
 */
export const signOut = async () => {
  const token = getToken();
  clearSession();
  if (token) {
    authAPI.logout(token).catch(() => { /* expired or offline */ });
  }
};

export type SignOutReason = 'idle' | 'expired';

/** Message the login page shows after an automatic sign-out. */
export const signOutMessage = (reason: string | null, idleMinutes?: number): string | null => {
  if (reason === 'idle') {
    return `You were signed out after ${idleMinutes || 30} minutes without activity, to keep this account safe. Please sign in again.`;
  }
  if (reason === 'expired') {
    return 'Your session has expired. Please sign in again.';
  }
  return null;
};
