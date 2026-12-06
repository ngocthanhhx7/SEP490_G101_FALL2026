import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { pendingSessionAdapter } from '../services/session-adapter.js';
import { SESSION_INVALIDATED_EVENT } from '../services/api-client.js';
import { isSingleRole } from '../utils/role-access.js';

const SessionContext = createContext(null);
const SESSION_HINT_KEY = 'pwc:authenticated-in-tab';

function hasSessionHint() {
  try { return window.sessionStorage.getItem(SESSION_HINT_KEY) === '1'; }
  catch { return false; }
}

function saveSessionHint(active) {
  // This tab-scoped hint only controls sign-in copy. It carries no identity or credentials.
  try {
    if (active) window.sessionStorage.setItem(SESSION_HINT_KEY, '1');
    else window.sessionStorage.removeItem(SESSION_HINT_KEY);
  } catch { /* Session handling is still available when browser storage is disabled. */ }
}

function validateSession(result) {
  if (!['guest', 'authenticated', 'pending'].includes(result?.status)) throw new Error('Invalid session result');
  if (result.status === 'authenticated') {
    const roles = Array.isArray(result.user?.roles) ? result.user.roles : [result.user?.role];
    if (!isSingleRole(roles)) throw new Error('Invalid session role');
  }
  return result;
}

export function SessionProvider({ adapter = pendingSessionAdapter, foreground = false, children }) {
  const [session, setSession] = useState({ status: 'loading' });
  const [revision, setRevision] = useState(0);
  const generation = useRef(0);
  const resolution = useRef(null);
  const adapterRef = useRef(adapter);
  const [revalidation, setRevalidation] = useState('idle');
  const recheck = useRef(null);
  const blocked = useRef(false);
  const wasAuthenticated = useRef(false);
  adapterRef.current = adapter;
  const rememberAuthentication = useCallback(() => {
    wasAuthenticated.current = true;
    saveSessionHint(true);
  }, []);
  const setGuest = useCallback(({ interrupted, reason }) => {
    const knownSession = wasAuthenticated.current || hasSessionHint();
    wasAuthenticated.current = false;
    saveSessionHint(false);
    setSession(previous => {
      if (reason === 'LOGGED_OUT') return { status: 'guest', reason: 'LOGGED_OUT' };
      if (reason === 'ACCOUNT_LOCKED') return { status: 'guest', reason: 'ACCOUNT_LOCKED' };
      if (reason === 'SESSION_EXPIRED') return { status: 'guest', reason: 'SESSION_EXPIRED' };
      if (interrupted && previous.reason === 'ACCOUNT_LOCKED') {
        return { status: 'guest', reason: 'ACCOUNT_LOCKED' };
      }
      return interrupted && (knownSession || previous.reason === 'SESSION_EXPIRED')
        ? { status: 'guest', reason: 'SESSION_EXPIRED' }
        : { status: 'guest' };
    });
  }, []);
  useEffect(() => {
    const current = ++generation.current;
    const controller = new AbortController();
    resolution.current = controller;
    recheck.current?.abort();
    recheck.current = null;
    blocked.current = false;
    setRevalidation('idle');
    setSession({ status: 'loading' });
    Promise.resolve().then(() => adapter.resolve({ signal: controller.signal }))
      .then((result) => {
        if (controller.signal.aborted || generation.current !== current) return;
        const next = validateSession(result);
        if (next.status === 'guest') setGuest({ interrupted: true, reason: next.reason });
        else {
          if (next.status === 'authenticated') rememberAuthentication();
          setSession(next);
        }
      }).catch(() => {
        if (!controller.signal.aborted && generation.current === current) setSession({ status: 'error' });
      });
    return () => controller.abort();
  }, [adapter, revision, rememberAuthentication, setGuest]);
  const clearSession = useCallback((interrupted, reason) => {
    ++generation.current;
    resolution.current?.abort();
    recheck.current?.abort();
    recheck.current = null;
    blocked.current = false;
    setRevalidation('idle');
    setGuest({ interrupted, reason });
  }, [setGuest]);
  const clearReason = useCallback(() => {
    setSession(previous => previous.status === 'guest' && previous.reason
      ? { status: 'guest' } : previous);
  }, []);
  const invalidate = useCallback((reason) => clearSession(true, reason), [clearSession]);
  useEffect(() => {
    const handleInvalidated = (event) => invalidate(event?.detail?.reason);
    window.addEventListener(SESSION_INVALIDATED_EVENT, handleInvalidated);
    return () => window.removeEventListener(SESSION_INVALIDATED_EVENT, handleInvalidated);
  }, [invalidate]);
  const refresh = useCallback(() => setRevision((value) => value + 1), []);
  // A confirmed profile save may update presentation without unloading protected
  // routes or changing session identity, roles, credentials or permissions.
  const updateDisplayName = useCallback(profile => {
    if (typeof profile?.id !== 'string' || typeof profile.displayName !== 'string'
      || !profile.displayName.trim() || profile.displayName.length > 100) return;
    setSession(current => current.status === 'authenticated' && current.user?.id === profile.id
      ? { ...current, user: { ...current.user, displayName: profile.displayName } } : current);
  }, []);
  const revalidate = useCallback(async () => {
    if (session.status !== 'authenticated' || recheck.current) return;
    const current = generation.current;
    const controller = new AbortController();
    recheck.current = controller;
    blocked.current = true;
    setRevalidation('checking');
    try {
      const result = validateSession(await adapterRef.current.resolve({ signal: controller.signal }));
      if (controller.signal.aborted || generation.current !== current) return;
      if (result.status === 'pending') throw new Error('Session verification pending');
      blocked.current = false;
      if (result.status === 'guest') {
        setGuest({ interrupted: true, reason: result.reason });
        setRevalidation('idle');
        return;
      }
      setSession(previous => {
        const sameUser = previous.user?.id === result.user.id
          && (previous.user.roles ?? [previous.user.role])[0] === (result.user.roles ?? [result.user.role])[0]
          && previous.user.displayName === result.user.displayName;
        return sameUser ? previous : result;
      });
      setRevalidation('idle');
    } catch {
      if (!controller.signal.aborted && generation.current === current) setRevalidation('error');
    } finally {
      if (recheck.current === controller) recheck.current = null;
    }
  }, [session.status, setGuest]);
  useEffect(() => {
    if (!foreground || session.status !== 'authenticated') return;
    const visible = () => { if (!document.hidden) revalidate(); };
    const resume = event => { if (event.persisted) visible(); };
    document.addEventListener('visibilitychange', visible);
    window.addEventListener('online', visible);
    window.addEventListener('pageshow', resume);
    return () => {
      document.removeEventListener('visibilitychange', visible);
      window.removeEventListener('online', visible);
      window.removeEventListener('pageshow', resume);
    };
  }, [foreground, revalidate, session.status]);
  useEffect(() => () => recheck.current?.abort(), []);

  const getCsrfToken = useCallback(() => blocked.current ? null : adapterRef.current.getCsrfToken?.() ?? null, []);
  const requestLoginOtp = useCallback(async (input) => {
    const action = adapterRef.current.requestLoginOtp;
    if (typeof action !== 'function') {
      const error = new Error('Login is not available in this session adapter');
      error.code = 'LOGIN_NOT_AVAILABLE';
      throw error;
    }
    return action(input);
  }, []);
  const login = useCallback(async (input) => {
    const action = adapterRef.current.login;
    if (typeof action !== 'function') {
      const error = new Error('Login is not available in this session adapter');
      error.code = 'LOGIN_NOT_AVAILABLE';
      throw error;
    }
    const current = ++generation.current;
    resolution.current?.abort();
    const result = validateSession(await action(input));
    if (generation.current !== current) return { status: 'guest' };
    if (result.status === 'authenticated') {
      rememberAuthentication();
      setSession(result);
    }
    return result;
  }, [rememberAuthentication]);
  const logout = useCallback(async () => {
    const logoutAction = adapterRef.current.logout;
    if (typeof logoutAction !== 'function') {
      const error = new Error('Logout is not available in this session adapter');
      error.code = 'LOGOUT_NOT_AVAILABLE';
      throw error;
    }
    const current = ++generation.current;
    resolution.current?.abort();
    recheck.current?.abort();
    recheck.current = null;
    try {
      await logoutAction();
      clearSession(false, 'LOGGED_OUT');
    } catch (error) {
      if (generation.current === current && blocked.current) void revalidate();
      throw error;
    }
  }, [clearSession, revalidate]);
  const value = useMemo(() => ({ ...session, invalidate, clearReason, refresh, revalidation, revalidate, updateDisplayName, getCsrfToken,
    requestLoginOtp, login, logout }),
  [session, invalidate, clearReason, refresh, revalidation, revalidate, updateDisplayName, getCsrfToken, requestLoginOtp, login, logout]);
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession({ optional = false } = {}) {
  const session = useContext(SessionContext);
  if (!session && optional) return { status: 'guest', user: null };
  if (!session) throw new Error('SessionProvider required');
  return session;
}
