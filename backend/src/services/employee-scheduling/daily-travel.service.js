import { createHash, randomUUID } from 'node:crypto';
import { Types } from 'mongoose';
import { edgeKey } from '../sitter-matching/routing.service.js';

const DAY = 86400000;
const OFFSET = 7 * 3600000;
const startOfDay = at => Math.floor((+at + OFFSET) / DAY) * DAY - OFFSET;
const key = (id, at) => id + ':' + new Date(+at + OFFSET).toISOString().slice(0, 10);
const active = ['ASSIGNED', 'IN_PROGRESS', 'COMPLETED'];

// The caller owns the visit transaction. A fresh token also fences retries after TTL deletion.
export async function requestDailyTravel(col, session, sitterId, startAt, now) {
  if (!sitterId || !startAt) return;
  const start = startOfDay(startAt);
  if (start + DAY <= +now) return;
  await col('sitterdayplans').updateOne({ _id: key(sitterId, startAt) }, {
    $set: { token: randomUUID(), sitterId: new Types.ObjectId(sitterId), start: new Date(start),
      dueAt: now, expiresAt: new Date(start + DAY) },
    $unset: { stops: '', fingerprint: '', calculatedAt: '' }
  }, { session, upsert: true });
}

async function source(db, plan, session) {
  const rows = await db.collection('visits').find({
    sitterId: plan.sitterId, state: { $in: active },
    startAt: { $gte: plan.start, $lt: plan.expiresAt }
  }, { session, projection: { startAt: 1, endAt: 1, 'snapshots.point.coordinates': 1 }, maxTimeMS: 3000 })
    .sort({ startAt: 1, _id: 1 }).limit(51).toArray();
  const fingerprint = createHash('sha256').update(JSON.stringify(rows.map(row =>
    [row._id, row.startAt, row.endAt, row.snapshots?.point?.coordinates]))).digest('hex');
  return { rows, fingerprint };
}

export function createDailyTravel({ connection, routingProvider, clock = Date.now }) {
  const db = connection.db, plans = db.collection('sitterdayplans');
  async function calculate(plan) {
    const { rows, fingerprint } = await source(db, plan);
    const points = rows.map(row => row.snapshots?.point?.coordinates);
    if (!rows.length || rows.length > 50 || points.some(p => !Array.isArray(p) || p.length !== 2 ||
      !p.every(Number.isFinite) || Math.abs(p[0]) > 180 || Math.abs(p[1]) > 90)) return null;
    const unique = [...new Map(points.map(p => [JSON.stringify(p), p])).values()];
    routingProvider.validatePoints?.(unique);
    const matrix = unique.length > 1 ? await routingProvider.matrix(unique) : null;
    const stops = rows.map((row, i) => {
      const previous = points[i - 1], point = points[i];
      const minutes = !i ? null : previous[0] === point[0] && previous[1] === point[1] ? 0 :
        matrix.map.get((routingProvider.edgeKey ?? edgeKey)(previous, point));
      if (i && (!Number.isFinite(minutes) || minutes < 0 || minutes > 1440)) throw new Error('Incomplete daily route');
      return { visitId: String(row._id), minutes: i ? Math.ceil(minutes) : null };
    });
    return { stops, fingerprint, calculatedAt: new Date(clock()) };
  }
  return { async runBatch() {
    const result = { processed: 0, failed: 0, skipped: 0 };
    for (let i = 0; i < 10; i++) {
      const now = clock();
      const plan = await plans.findOneAndUpdate({ dueAt: { $lte: new Date(now) }, expiresAt: { $gt: new Date(now) } },
        { $set: { dueAt: new Date(now + 60000), token: randomUUID() } },
        { sort: { dueAt: 1 }, returnDocument: 'after' });
      if (!plan) break;
      const guard = { _id: plan._id, token: plan.token };
      try {
        const data = await calculate(plan);
        if (!data) {
          await plans.deleteOne(guard);
          result.skipped++;
        } else {
          const saved = await plans.updateOne(guard, { $set: data, $unset: { dueAt: '' } });
          if (saved.matchedCount) result.processed++;
          else result.skipped++;
        }
      } catch {
        await plans.updateOne(guard, { $set: { dueAt: new Date(clock() + 300000) } });
        result.failed++;
      }
    }
    return result;
  } };
}

// Validate complete days even when the UI asks for a single page or just the next three visits.
export async function readDailyTravel(db, session, sitterId, visits, now) {
  const keys = [...new Set(visits.map(row => key(sitterId, new Date(row.startsAt))))];
  const minutes = new Map();
  if (!keys.length) return minutes;
  const plans = await db.collection('sitterdayplans').find({
    _id: { $in: keys }, sitterId, expiresAt: { $gt: now }, stops: { $exists: true }
  }, { session, maxTimeMS: 2000 }).toArray();
  for (const plan of plans) {
    const { fingerprint, rows } = await source(db, plan, session);
    if (fingerprint !== plan.fingerprint || rows.length !== plan.stops.length ||
        rows.some((row, i) => String(row._id) !== plan.stops[i].visitId)) continue;
    for (const stop of plan.stops.slice(1)) minutes.set(stop.visitId, stop.minutes);
  }
  return minutes;
}
