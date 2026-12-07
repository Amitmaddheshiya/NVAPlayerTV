import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { authAPI } from '../services/api';

const ACTIVITY_KEY = 'lastActivity';
const ACTIVITY_EVENTS = ['mousemove', 'mousedown', 'keydown', 'scroll', 'touchstart', 'click'];
const CHECK_INTERVAL_MS = 30 * 1000;
const ACTIVITY_WRITE_THROTTLE_MS = 10 * 1000;

/**
 * Idle-session logout for the CMS. The JWT lifetime itself is enforced
 * server-side (GlobalConfig.sessionTimeoutHours); this hook implements the
 * separate idle timeout (GlobalConfig.sessionIdleMinutes, delivered in the
 * login response and cached in localStorage as `session`).
 *
 * - idleMinutes <= 0 or missing  → disabled (older sessions without the
 *   `session` key simply never idle out; the JWT still bounds them).
 * - Activity is tracked via DOM events, throttled to one localStorage write
 *   per 10s. `lastActivity` is shared across tabs, so activity in any tab
 *   keeps every tab alive.
 * - On expiry: best-effort server logout (blacklists the JWT), then local
 *   storage is cleared and the user is sent to /login.
 */
export const SessionTimeout = () => {
  const navigate = useNavigate();

  useEffect(() => {
    if (!localStorage.getItem('token')) return;

    let session: { idleMinutes?: number } | null = null;
    try {
      session = JSON.parse(localStorage.getItem('session') || 'null');
    } catch {
      session = null;
    }
    const idleMinutes = Number(session?.idleMinutes);
    if (!Number.isFinite(idleMinutes) || idleMinutes <= 0) return;

    const idleMs = idleMinutes * 60 * 1000;

    // Seed lastActivity on first run so an already-open tab doesn't
    // instantly expire before the user interacts.
    if (!localStorage.getItem(ACTIVITY_KEY)) {
      localStorage.setItem(ACTIVITY_KEY, String(Date.now()));
    }

    let lastWrite = 0;
    const markActivity = () => {
      const now = Date.now();
      if (now - lastWrite < ACTIVITY_WRITE_THROTTLE_MS) return;
      lastWrite = now;
      localStorage.setItem(ACTIVITY_KEY, String(now));
    };

    const expire = () => {
      // Best-effort blacklist of the JWT — ignore failures (offline etc.).
      authAPI.logout().catch(() => {});
      localStorage.removeItem('token');
      localStorage.removeItem('user');
      localStorage.removeItem('session');
      localStorage.removeItem(ACTIVITY_KEY);
      navigate('/login', { replace: true });
    };

    const check = () => {
      if (!localStorage.getItem('token')) return; // already logged out elsewhere
      const last = Number(localStorage.getItem(ACTIVITY_KEY) || '0');
      if (!last || Date.now() - last >= idleMs) expire();
    };

    ACTIVITY_EVENTS.forEach((evt) =>
      window.addEventListener(evt, markActivity, { passive: true })
    );
    const interval = window.setInterval(check, CHECK_INTERVAL_MS);
    // Also check when the tab regains focus — covers laptops that sleep.
    const onVisible = () => {
      if (document.visibilityState === 'visible') check();
    };
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      ACTIVITY_EVENTS.forEach((evt) => window.removeEventListener(evt, markActivity));
      document.removeEventListener('visibilitychange', onVisible);
      window.clearInterval(interval);
    };
  }, [navigate]);

  return null;
};
