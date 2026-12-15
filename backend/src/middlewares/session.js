import { hasRole, isSingleRole } from '../utils/roles.js';
export { hasRole } from '../utils/roles.js';
import { AppError } from '../utils/app-error.js';
import { ACCOUNT_ROLES } from '../constants/account-roles.js';

const ROLES = new Set(ACCOUNT_ROLES);
const FORBIDDEN_MESSAGE = 'You do not have permission to open this page.';

export function requireSession(sessionPort, { clock = Date.now } = {}) {
  if (
    typeof sessionPort?.authenticate !== 'function' ||
    typeof clock !== 'function'
  ) {
    throw new TypeError('A session authentication port and clock are required');
  }
  return async (req, _res, next) => {
    const session = await sessionPort.authenticate(req);
    if (
      !session ||
      session.state !== 'ACTIVE' ||
      session.synthetic === true ||
      !isSingleRole(session.roles) ||
      !Number.isFinite(session.expiresAt) ||
      session.expiresAt <= clock()
    ) {
      let reason = null;
      if (session?.state === 'LOCKED' && session.synthetic !== true) {
        reason = 'ACCOUNT_LOCKED';
      } else if (session && Number.isFinite(session.expiresAt) && session.expiresAt <= clock()) {
        reason = 'SESSION_EXPIRED';
      } else if (!session && typeof sessionPort.classifyUnauthenticated === 'function') {
        reason = await sessionPort.classifyUnauthenticated(req);
      }
      throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required', reason ? { reason } : {});
    }
    req.auth = Object.freeze({
      userId: session.userId,
      sessionId: session.sessionId,
      state: session.state,
      roles: Object.freeze([...session.roles]),
      expiresAt: session.expiresAt
    });
    next();
  };
}

export function requireRoles(...roles) {
  if (roles.length === 0 || roles.some((role) => !ROLES.has(role))) {
    throw new TypeError('At least one supported role is required');
  }
  return (req, _res, next) => {
    if (!req.auth)
      return next(
        new AppError(401, 'UNAUTHENTICATED', 'Authentication required')
      );
    if (!roles.some((role) => hasRole(req.auth.roles, role))) {
      return next(new AppError(403, 'FORBIDDEN', FORBIDDEN_MESSAGE));
    }
    next();
  };
}

export function requireCsrf(sessionPort, { allowedOrigins } = {}) {
  if (typeof sessionPort?.verifyCsrf !== 'function') {
    throw new TypeError('A CSRF verification port is required');
  }
  if (
    allowedOrigins !== undefined &&
    (!Array.isArray(allowedOrigins) ||
      allowedOrigins.some((origin) => typeof origin !== 'string'))
  ) {
    throw new TypeError('Allowed origins must be an array of origins');
  }
  return async (req, _res, next) => {
    const origin = req.get('origin');
    const expectedOrigin = `${req.protocol}://${req.get('host')}`;
    const originAllowed =
      typeof origin === 'string' &&
      (() => {
        try {
          const parsed = new URL(origin);
          return (
            parsed.origin === origin &&
            (allowedOrigins
              ? allowedOrigins.includes(parsed.origin)
              : parsed.origin === expectedOrigin)
          );
        } catch {
          return false;
        }
      })();
    if (
      !req.auth ||
      !originAllowed ||
      typeof req.get('x-csrf-token') !== 'string' ||
      !(await sessionPort.verifyCsrf(req.auth, req.get('x-csrf-token')))
    ) {
      throw new AppError(403, 'CSRF_REJECTED', 'Request verification failed');
    }
    next();
  };
}

export function optionalSessionWithCsrf(sessionPort, { clock = Date.now } = {}) {
  const authenticate = requireSession(sessionPort, { clock });
  const verifyCsrf = requireCsrf(sessionPort);
  const proceed = () => {};

  return async (req, res, next) => {
    delete req.auth;
    if (!req.get('x-csrf-token')) return next();
    try {
      await authenticate(req, res, proceed);
      await verifyCsrf(req, res, proceed);
    } catch (error) {
      delete req.auth;
      if (!(error instanceof AppError) || !['UNAUTHENTICATED', 'CSRF_REJECTED'].includes(error.code)) throw error;
    }
    next();
  };
}

export function requireGuestOrCustomer(sessionPort) {
  return async (req, _res, next) => {
    const session = await sessionPort?.authenticate(req, { revokeInvalid: false });
    if (session && !hasRole(session.roles, 'CUSTOMER')) {
      throw new AppError(403, 'FORBIDDEN', FORBIDDEN_MESSAGE);
    }
    next();
  };
}

export function requireGuestOrRoles(sessionPort, ...roles) {
  if (roles.length === 0 || roles.some((role) => !ROLES.has(role))) {
    throw new TypeError('At least one supported role is required');
  }
  return async (req, _res, next) => {
    const session = await sessionPort?.authenticate(req, { revokeInvalid: false });
    if (session && !roles.some((role) => hasRole(session.roles, role))) {
      throw new AppError(403, 'FORBIDDEN', FORBIDDEN_MESSAGE);
    }
    next();
  };
}
