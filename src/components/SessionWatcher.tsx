import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { authAPI } from '../services/api';
import { getSessionMeta, getToken, lastActivity, markActivity, saveSessionMeta } from '../utils/auth';
import { signOut, type SignOutReason } from '../utils/session';
import '../styles/SessionWatcher.css';

/** How long before the idle sign-out the warning appears. */
const WARN_SECONDS = 60;
/** While someone is active, refresh the server's idle clock this often. */
const KEEPALIVE_MS = 5 * 60 * 1000;
const ACTIVITY_EVENTS = ['mousedown', 'mousemove', 'keydown', 'wheel', 'scroll', 'touchstart'] as const;

const fmt = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

/**
 * Signs a user out after a period without activity, with a one-minute
 * warning, and when the session reaches its hard limit.
 *
 * The SERVER enforces both limits (an expired token gets a 401 whatever this
 * component does). This is what makes that humane: a warning first, a
 * keep-alive while someone is reading a page without making API calls, and a
 * clear message on the login page instead of a silent bounce.
 */
const SessionWatcher = () => {
  const navigate = useNavigate();
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);
  const warningOpen = useRef(false);
  const ending = useRef(false);
  const lastPing = useRef(Date.now());
  const lastWrite = useRef(0);

  const end = useCallback(async (reason: SignOutReason) => {
    if (ending.current) return;
    ending.current = true;
    warningOpen.current = false;
    setSecondsLeft(null);
    const idle = getSessionMeta().idle_minutes;
    await signOut();
    navigate(`/login?session=${reason}&idle=${idle}`, { replace: true });
  }, [navigate]);

  const keepAlive = useCallback(async () => {
    lastPing.current = Date.now();
    try {
      const res = await authAPI.session();
      saveSessionMeta(res.data);
    } catch {
      /* a 401 is handled by the API layer (redirect to login) */
    }
  }, []);

  // Record activity — throttled, and ignored while the warning is up so that
  // merely moving the mouse toward the button does not dismiss it silently.
  useEffect(() => {
    const onActivity = () => {
      if (warningOpen.current || !getToken()) return;
      const now = Date.now();
      if (now - lastWrite.current > 5000) {
        lastWrite.current = now;
        markActivity();
      }
    };
    ACTIVITY_EVENTS.forEach(e => window.addEventListener(e, onActivity, { passive: true, capture: true }));
    return () => ACTIVITY_EVENTS.forEach(e => window.removeEventListener(e, onActivity, { capture: true }));
  }, []);

  useEffect(() => {
    const tick = () => {
      if (!getToken()) {
        // Signed out (here or in another tab) — reset for the next sign-in.
        ending.current = false;
        if (warningOpen.current) {
          warningOpen.current = false;
          setSecondsLeft(null);
        }
        return;
      }
      if (ending.current) return;

      const meta = getSessionMeta();
      const now = Date.now();

      if (meta.expires_at && now >= Date.parse(meta.expires_at)) {
        end('expired');
        return;
      }
      if (meta.idle_minutes <= 0) return;

      const limitMs = meta.idle_minutes * 60_000;
      const idleMs = now - lastActivity();

      if (idleMs >= limitMs) {
        end('idle');
        return;
      }

      const left = Math.ceil((limitMs - idleMs) / 1000);
      if (left <= WARN_SECONDS) {
        warningOpen.current = true;
        setSecondsLeft(left);
        return;
      }

      // Activity in another tab can close a warning shown here.
      if (warningOpen.current) {
        warningOpen.current = false;
        setSecondsLeft(null);
      }

      if (lastActivity() > lastPing.current && now - lastPing.current >= KEEPALIVE_MS) {
        keepAlive();
      }
    };

    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [end, keepAlive]);

  const stay = () => {
    warningOpen.current = false;
    setSecondsLeft(null);
    markActivity();
    keepAlive();
  };

  if (secondsLeft === null) return null;

  return (
    <div className="sw-overlay" role="alertdialog" aria-modal="true" aria-labelledby="sw-title">
      <div className="sw-card">
        <div className="sw-icon" aria-hidden="true">⏳</div>
        <h2 id="sw-title" className="sw-title">Are you still there?</h2>
        <p className="sw-text">
          For your security, you will be signed out in
        </p>
        <div className="sw-countdown">{fmt(secondsLeft)}</div>
        <p className="sw-sub">
          because there has been no activity for a while. Unsaved changes will be lost.
        </p>
        <div className="sw-actions">
          <button type="button" className="sw-btn sw-btn-primary" onClick={stay} autoFocus>
            Stay signed in
          </button>
          <button type="button" className="sw-btn sw-btn-ghost" onClick={() => end('idle')}>
            Sign out now
          </button>
        </div>
      </div>
    </div>
  );
};

export default SessionWatcher;
