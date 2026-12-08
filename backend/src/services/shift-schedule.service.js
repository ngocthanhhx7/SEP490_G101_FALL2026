import { Types } from 'mongoose';
import { AppError } from '../utils/app-error.js';
import { hasRole } from '../utils/roles.js';
import { shiftScheduleQuery } from '../validators/shift-schedule.validator.js';
import { normalizeWorkingWindows } from './sitter-availability.service.js';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const QUERY_TIMEOUT_MS = 5000;
const MAX_ACTIVE_SITTERS = 200;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const WEEKDAY_LABELS = Object.freeze([
  'Thứ Hai',
  'Thứ Ba',
  'Thứ Tư',
  'Thứ Năm',
  'Thứ Sáu',
  'Thứ Bảy',
  'Chủ Nhật'
]);
const nameCollator = new Intl.Collator('vi', { sensitivity: 'base' });

function vietnamLocalDate(at) {
  return new Date(+at + 7 * HOUR_MS).toISOString().slice(0, 10);
}

function addLocalDays(dateString, offsetDays) {
  const utc = Date.parse(`${dateString}T00:00:00Z`) + offsetDays * DAY_MS;
  return new Date(utc).toISOString().slice(0, 10);
}

function mondayOfWeek(dateString) {
  const day = new Date(`${dateString}T00:00:00Z`).getUTCDay(); // 0=Sun..6=Sat
  const offsetToMonday = day === 0 ? -6 : 1 - day;
  return addLocalDays(dateString, offsetToMonday);
}

function buildWeekDays(mondayDate) {
  return WEEKDAY_LABELS.map((label, index) => ({
    weekday: index + 1,
    label,
    date: addLocalDays(mondayDate, index)
  }));
}

function expandRangeInWeek(startDate, endDate, weekStart, weekEnd) {
  if (!DATE_ONLY.test(startDate ?? '') || !DATE_ONLY.test(endDate ?? '')) return [];
  const from = startDate > weekStart ? startDate : weekStart;
  const to = endDate < weekEnd ? endDate : weekEnd;
  if (from > to) return [];
  const dates = [];
  for (let current = from; current <= to && dates.length < 7; current = addLocalDays(current, 1)) {
    dates.push(current);
  }
  return dates;
}

function normalizeSitterWindows(rawWindows) {
  if (!Array.isArray(rawWindows) || !rawWindows.length) return [];
  try {
    return normalizeWorkingWindows(rawWindows).map(window => ({
      weekday: window.weekday,
      startLocalTime: window.startLocalTime,
      endLocalTime: window.endLocalTime,
      workLocation: window.workLocation === 'SHOP' ? 'SHOP' : 'HOME'
    }));
  } catch {
    return [];
  }
}

function toVietnamDate(value) {
  if (DATE_ONLY.test(value ?? '')) return value;
  if (value instanceof Date && Number.isFinite(value.getTime())) return vietnamLocalDate(value);
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return vietnamLocalDate(new Date(parsed));
  }
  return null;
}

function resolveWeekWindows({ days, sitterRevisions, availability }) {
  const resolved = [];
  if (sitterRevisions?.length) {
    const normalizedByRevision = new Map();
    for (const day of days) {
      const revision = sitterRevisions.find(row => DATE_ONLY.test(row.effectiveDate ?? '') && row.effectiveDate <= day.date);
      if (!revision) continue;
      let normalized = normalizedByRevision.get(revision);
      if (!normalized) {
        normalized = normalizeSitterWindows(revision.workingWindows);
        normalizedByRevision.set(revision, normalized);
      }
      for (const window of normalized) {
        if (window.weekday === day.weekday) resolved.push(window);
      }
    }
    return resolved;
  }

  if (!availability) return resolved;
  const fallbackEffectiveFrom = toVietnamDate(availability.effectiveFrom);
  const normalized = normalizeSitterWindows(availability.workingWindows);
  for (const day of days) {
    if (fallbackEffectiveFrom && fallbackEffectiveFrom > day.date) continue;
    for (const window of normalized) {
      if (window.weekday === day.weekday) resolved.push(window);
    }
  }
  return resolved;
}

export function createShiftScheduleService({ connection, clock = Date.now }) {
  function authorize(actor) {
    if (!actor?.userId || actor.state !== 'ACTIVE' || !Number.isFinite(actor.expiresAt) || actor.expiresAt <= clock()) {
      throw new AppError(401, 'UNAUTHENTICATED', 'Session required');
    }
    if (!hasRole(actor.roles, 'STAFF')) {
      throw new AppError(403, 'FORBIDDEN', 'Staff access required');
    }
  }

  return Object.freeze({
    async read({ actor, query = {} } = {}) {
      authorize(actor);
      const filters = shiftScheduleQuery(query);
      const now = new Date(clock());
      const today = vietnamLocalDate(now);
      const weekStart = mondayOfWeek(filters.weekStart ?? today);
      const days = buildWeekDays(weekStart);
      const weekEnd = days[6].date;

      const knownCollections = [
        'users',
        'sitterstatuses',
        'employmentcontracts',
        'employeeavailabilities',
        'employeeavailabilityrevisions',
        'employeedayoffrequests',
        'aisitterprofiles'
      ];
      const existingRows = await connection.db.listCollections(
        { name: { $in: knownCollections } },
        { nameOnly: true }
      ).toArray();
      const existing = new Set(existingRows.map(row => row.name));

      if (!existing.has('users') || !existing.has('sitterstatuses')) {
        return {
          asOf: now.toISOString(),
          weekStart,
          weekEnd,
          workLocation: filters.workLocation,
          days,
          items: []
        };
      }

      return connection.transaction(async session => {
        const options = { session, maxTimeMS: QUERY_TIMEOUT_MS, allowDiskUse: false };
        const activeUsers = await connection.db.collection('users').aggregate([
          { $match: { roles: 'PET_SITTER', state: 'ACTIVE', synthetic: { $ne: true } } },
          {
            $lookup: {
              from: 'sitterstatuses',
              localField: '_id',
              foreignField: 'userId',
              as: 'sitterStatus',
              pipeline: [{ $match: { status: 'ACTIVE' } }, { $project: { _id: 1 } }]
            }
          },
          { $match: { 'sitterStatus.0': { $exists: true } } },
          { $project: { _id: 1, displayName: 1 } },
          { $limit: MAX_ACTIVE_SITTERS }
        ], options).toArray();

        if (!activeUsers.length) {
          return {
            asOf: now.toISOString(),
            weekStart,
            weekEnd,
            workLocation: filters.workLocation,
            days,
            items: []
          };
        }

        const sortedUsers = [...activeUsers].sort((left, right) =>
          nameCollator.compare(left.displayName ?? '', right.displayName ?? '')
          || String(left._id).localeCompare(String(right._id))
        );
        const objectIds = sortedUsers.map(user => user._id instanceof Types.ObjectId ? user._id : new Types.ObjectId(String(user._id)));
        const sitterIds = objectIds.map(String);

        const contracts = existing.has('employmentcontracts')
          ? await connection.db.collection('employmentcontracts').aggregate([
            {
              $match: {
                employeeId: { $in: objectIds },
                supersededAt: null,
                effectiveAt: { $lte: now },
                signedAt: { $lte: now },
                $or: [{ endsAt: { $exists: false } }, { endsAt: null }, { endsAt: { $gt: now } }]
              }
            },
            { $sort: { effectiveAt: -1, version: -1 } },
            {
              $group: {
                _id: '$employeeId',
                employmentType: { $first: '$employmentType' },
                employeeCode: { $first: '$employeeCode' }
              }
            }
          ], options).toArray()
          : [];
        const contractsBySitter = new Map(contracts.map(row => [String(row._id), row]));

        const revisions = existing.has('employeeavailabilityrevisions')
          ? await connection.db.collection('employeeavailabilityrevisions').aggregate([
            { $match: { sitterId: { $in: sitterIds } } },
            {
              $addFields: {
                effectiveInstant: {
                  $switch: {
                    branches: [
                      { case: { $eq: [{ $type: '$effectiveFrom' }, 'date'] }, then: '$effectiveFrom' },
                      {
                        case: {
                          $and: [
                            { $eq: [{ $type: '$effectiveFrom' }, 'string'] },
                            { $regexMatch: { input: '$effectiveFrom', regex: '^\\d{4}-\\d{2}-\\d{2}$' } }
                          ]
                        },
                        then: {
                          $dateFromString: {
                            dateString: { $concat: ['$effectiveFrom', 'T00:00:00+07:00'] },
                            onError: null,
                            onNull: null
                          }
                        }
                      },
                      {
                        case: { $eq: [{ $type: '$effectiveFrom' }, 'string'] },
                        then: {
                          $dateFromString: {
                            dateString: '$effectiveFrom',
                            onError: null,
                            onNull: null
                          }
                        }
                      }
                    ],
                    default: null
                  }
                }
              }
            },
            { $match: { effectiveInstant: { $ne: null } } },
            {
              $addFields: {
                effectiveDate: {
                  $dateToString: {
                    date: '$effectiveInstant',
                    format: '%Y-%m-%d',
                    timezone: 'Asia/Ho_Chi_Minh'
                  }
                }
              }
            },
            { $match: { effectiveDate: { $lte: weekEnd } } },
            { $sort: { sitterId: 1, effectiveInstant: -1, version: -1 } },
            {
              $group: {
                _id: {
                  sitterId: '$sitterId',
                  bucket: {
                    $cond: [{ $lte: ['$effectiveDate', weekStart] }, weekStart, '$effectiveDate']
                  }
                },
                sitterId: { $first: '$sitterId' },
                effectiveDate: { $first: '$effectiveDate' },
                effectiveInstant: { $first: '$effectiveInstant' },
                version: { $first: '$version' },
                workingWindows: { $first: '$workingWindows' }
              }
            },
            { $sort: { sitterId: 1, effectiveDate: -1, effectiveInstant: -1, version: -1 } }
          ], options).toArray()
          : [];
        const revisionsBySitter = new Map();
        for (const row of revisions) {
          const id = String(row.sitterId);
          const list = revisionsBySitter.get(id);
          if (list) list.push(row);
          else revisionsBySitter.set(id, [row]);
        }

        const availabilities = existing.has('employeeavailabilities')
          ? await connection.db.collection('employeeavailabilities')
            .find({ _id: { $in: sitterIds } }, { session, projection: { workingWindows: 1, dayOffDates: 1, effectiveFrom: 1 }, maxTimeMS: QUERY_TIMEOUT_MS })
            .limit(sitterIds.length)
            .toArray()
          : [];
        const availabilitiesBySitter = new Map(availabilities.map(row => [String(row._id), row]));

        const capabilities = existing.has('aisitterprofiles')
          ? await connection.db.collection('aisitterprofiles')
            .find({ userId: { $in: objectIds } }, { session, projection: { userId: 1, dayOffDates: 1 }, maxTimeMS: QUERY_TIMEOUT_MS })
            .limit(sitterIds.length)
            .toArray()
          : [];

        const approvedRequests = existing.has('employeedayoffrequests')
          ? await connection.db.collection('employeedayoffrequests')
            .find(
              {
                sitterId: { $in: sitterIds },
                state: 'APPROVED',
                startDate: { $lte: weekEnd },
                endDate: { $gte: weekStart }
              },
              { session, projection: { sitterId: 1, startDate: 1, endDate: 1 }, maxTimeMS: QUERY_TIMEOUT_MS }
            )
            .limit(1000)
            .toArray()
          : [];

        const daysOffBySitter = new Map(sitterIds.map(id => [id, new Set()]));
        const recordDayOff = (sitterId, date) => {
          if (DATE_ONLY.test(date ?? '') && date >= weekStart && date <= weekEnd) {
            daysOffBySitter.get(sitterId)?.add(date);
          }
        };
        for (const row of availabilities) {
          for (const date of row.dayOffDates ?? []) recordDayOff(String(row._id), date);
        }
        for (const row of capabilities) {
          for (const date of row.dayOffDates ?? []) recordDayOff(String(row.userId), date);
        }
        for (const row of approvedRequests) {
          for (const date of expandRangeInWeek(row.startDate, row.endDate, weekStart, weekEnd)) {
            recordDayOff(String(row.sitterId), date);
          }
        }

        const items = [];
        for (const user of sortedUsers) {
          const sitterId = String(user._id);
          const contract = contractsBySitter.get(sitterId);
          const code = typeof contract?.employeeCode === 'string' && contract.employeeCode.trim()
            ? contract.employeeCode.trim()
            : null;
          const employmentType = ['FULL_TIME', 'PART_TIME'].includes(contract?.employmentType)
            ? contract.employmentType
            : 'MISSING';
          const allWindows = resolveWeekWindows({
            days,
            sitterRevisions: revisionsBySitter.get(sitterId),
            availability: availabilitiesBySitter.get(sitterId)
          });
          const filteredWindows = filters.workLocation
            ? allWindows.filter(window => window.workLocation === filters.workLocation)
            : allWindows;
          if (filters.workLocation && !filteredWindows.length) continue;

          items.push({
            id: sitterId,
            code,
            displayName: typeof user.displayName === 'string' && user.displayName.trim()
              ? user.displayName.trim()
              : 'Người chăm sóc',
            employmentType,
            workingWindows: filteredWindows,
            approvedDaysOff: [...(daysOffBySitter.get(sitterId) ?? [])].sort()
          });
        }

        return {
          asOf: now.toISOString(),
          weekStart,
          weekEnd,
          workLocation: filters.workLocation,
          days,
          items
        };
      }, { readConcern: { level: 'snapshot' }, readPreference: 'primary' });
    }
  });
}
