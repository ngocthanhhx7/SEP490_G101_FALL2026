import { Types } from 'mongoose';
import {
  BOOKING_LIMIT_BOUNDS,
  BOOKING_POLICY_ACTION,
  BOOKING_POLICY_KEY,
  DEFAULT_BOOKING_LIMITS,
  FREE_CANCELLATION_HOURS,
  LATE_CANCELLATION_FEE_PERCENT,
  MAX_BOOKING_VISITS,
  PAYMENT_WINDOW_MINUTES
} from '../../constants/booking-policy.js';
import { createCatalogChange } from '../../models/catalog-change-provenance.model.js';
import { systemSettingVersionModel } from '../../models/system-setting-version.model.js';
import { createUnitOfWork } from '../unit-of-work.service.js';
import { AppError } from '../../utils/app-error.js';
import { bookingPolicyInput, validBookingLimits } from '../../validators/booking-policy.validator.js';

function view(row) {
  if (row && !validBookingLimits(row.bookingLimits)) {
    throw new AppError(503, 'BOOKING_POLICY_UNAVAILABLE', 'Booking policy limits are invalid');
  }
  return row ? {
    ...row.bookingLimits, version: row.version, effectiveAt: row.effectiveAt,
    changedBy: String(row.changedBy), reason: row.reason
  } : { ...DEFAULT_BOOKING_LIMITS, version: 0, effectiveAt: null };
}

export function createBookingPolicyService({ connection, clock = Date.now, demoWindow = null }) {
  const Setting = systemSettingVersionModel(connection);
  const uow = createUnitOfWork(connection);
  const key = BOOKING_POLICY_KEY;
  const latest = session => Setting.findOne({ key }).sort({ version: -1 }).session(session).maxTimeMS(2000).lean();

  async function current(at = new Date(clock()), session = null) {
    const limits = view(await Setting.findOne({ key, effectiveAt: { $lte: at } })
      .sort({ effectiveAt: -1 }).session(session).maxTimeMS(2000).lean());
    return { ...limits, noticeMinutes: demoWindow?.noticeMinutes ?? limits.noticeHours * 60 };
  }

  return {
    current,
    async publicLimits() {
      const { noticeHours, noticeMinutes, maxSpanDays } = await current();
      return {
        noticeHours,
        maxSpanDays,
        maxVisits: MAX_BOOKING_VISITS,
        freeCancellationHours: FREE_CANCELLATION_HOURS,
        cancellationFeePercent: LATE_CANCELLATION_FEE_PERCENT,
        paymentWindowMinutes: demoWindow ? demoWindow.paymentWindowMinutes : PAYMENT_WINDOW_MINUTES,
        ...(demoWindow ? { noticeMinutes } : {})
      };
    },
    async overview() {
      return uow.run(async session => {
        const active = await current(new Date(clock()), session);
        const history = await Setting.find({ key }).sort({ version: -1 })
          .limit(20).session(session).maxTimeMS(2000).lean();
        return { current: active, latestVersion: history[0]?.version ?? 0,
          history: history.map(view), bounds: BOOKING_LIMIT_BOUNDS };
      });
    },
    async update(actor, body) {
      const { expectedVersion, limits, reason } = bookingPolicyInput(body);
      const conflict = () => new AppError(409, 'VERSION_CONFLICT', 'Booking policy changed. Reload the current version.');
      try {
        return await uow.run(async session => {
          const at = new Date(clock());
          const guard = await connection.db.collection('users').updateOne({
            _id: new Types.ObjectId(actor.userId), roles: ['ADMIN'], state: 'ACTIVE', synthetic: { $ne: true },
            ...(actor.authEpoch === undefined ? {} : { authEpoch: actor.authEpoch })
          }, { $inc: { schedulingGuardVersion: 1 } }, { session });
          if (!guard.matchedCount) throw new AppError(403, 'FORBIDDEN', 'Active Admin role required');
          const previous = await latest(session);
          if ((previous?.version ?? 0) !== expectedVersion) throw conflict();
          const before = view(previous);
          const changedFields = Object.keys(limits).filter(field => limits[field] !== before[field]);
          if (!changedFields.length) return view(previous);
          const effectiveAt = previous?.effectiveAt >= at ? new Date(+previous.effectiveAt + 1) : at;
          const [row] = await Setting.create([{
            key, version: expectedVersion + 1, bookingLimits: limits,
            changeAudit: createCatalogChange(BOOKING_POLICY_ACTION, changedFields.map(field => `bookingLimits.${field}`)),
            changedBy: actor.userId, reason, effectiveAt, recordedAt: at
          }], { session });
          return view(row.toObject());
        });
      } catch (error) {
        if (error.code === 11000) throw conflict();
        if (error.code === 121) {
          throw new AppError(503, 'BOOKING_POLICY_STORAGE_NOT_READY', 'Booking policy storage is not ready');
        }
        throw error;
      }
    }
  };
}
