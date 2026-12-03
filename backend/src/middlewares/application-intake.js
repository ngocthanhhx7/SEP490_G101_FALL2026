import { APPLICATION_INTAKE_COOKIE, createGuestIntakeService } from '../services/applications/guest-intake.service.js';
import { AppError } from '../utils/app-error.js';

const SUBMIT_WINDOW_MS = 60 * 60 * 1000;
const MAX_SUBMITS_PER_HOUR = 3;
const MAX_RATE_KEYS = 5000;
const VIETNAM_CLOCK = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23'
});

function formatVietnamClock(timestamp) {
  const parts = Object.fromEntries(
    VIETNAM_CLOCK.formatToParts(new Date(timestamp)).map(part => [part.type, part.value])
  );
  return `${parts.hour}:${parts.minute}`;
}

function cookie(req) {
  return req.get('cookie')?.split(';').map(value => value.trim()).find(value => value.startsWith(`${APPLICATION_INTAKE_COOKIE}=`))?.slice(APPLICATION_INTAKE_COOKIE.length + 1);
}
export function applicationIntakeMiddleware({ secret, clock = Date.now, secure = false }) {
  const service = createGuestIntakeService({ secret, clock });
  const submitHistory = new Map();
  function sameOrigin(req, _res, next) {
    const origin = req.get('origin');
    if (req.get('sec-fetch-site') === 'cross-site' || (origin && origin !== `${req.protocol}://${req.get('host')}`))
      return next(new AppError(403, 'FORBIDDEN', 'Request origin is not allowed'));
    next();
  }
  function submitRateLimit(req, _res, next) {
    const now = clock();
    const cutoff = now - SUBMIT_WINDOW_MS;
    const key = req.ip || 'unknown';
    const active = (submitHistory.get(key) ?? []).filter(timestamp => timestamp > cutoff);
    if (active.length >= MAX_SUBMITS_PER_HOUR) {
      submitHistory.set(key, active);
      const retryAtMs = active[0] + SUBMIT_WINDOW_MS;
      const retryAfterSeconds = Math.max(1, Math.ceil((retryAtMs - now) / 1000));
      const retryTime = formatVietnamClock(retryAtMs);
      return next(new AppError(429, 'APPLICATION_RATE_LIMITED',
        `Too many applications have been sent. Please try again after ${retryTime}.`, {
          retryAfterAt: new Date(retryAtMs).toISOString(),
          retryAfterSeconds
        }));
    }
    if (!submitHistory.has(key) && submitHistory.size >= MAX_RATE_KEYS) {
      for (const [entryKey, timestamps] of submitHistory) {
        if (!timestamps.some(timestamp => timestamp > cutoff)) submitHistory.delete(entryKey);
      }
      if (submitHistory.size >= MAX_RATE_KEYS) {
        submitHistory.delete(submitHistory.keys().next().value);
      }
    }
    active.push(now);
    submitHistory.set(key, active);
    next();
  }
  return {
    sameOrigin,
    open(req, res, next) {
      const intake = service.open(cookie(req));
      res.cookie(APPLICATION_INTAKE_COOKIE, intake.token, { httpOnly: true, secure, sameSite: 'strict', path: '/api/v1', maxAge: 7200000 });
      req.applicationIntake = intake;
      next();
    },
    require(req, _res, next) {
      try { req.applicationApplicant = service.authenticate(cookie(req), req.get('X-Application-Token')); next(); }
      catch (error) { next(error); }
    },
    submitRateLimit,
    // The image service accepts an owner capability. It does not create an account.
    documentOwner(req, _res, next) { req.auth = req.applicationApplicant; next(); }
  };
}
