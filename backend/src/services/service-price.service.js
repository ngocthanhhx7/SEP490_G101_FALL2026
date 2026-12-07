import { Types } from 'mongoose';
import { createCatalogChange } from '../models/catalog-change-provenance.model.js';
import { pricingModels } from '../models/pricing.model.js';
import { serviceModel } from '../models/service.model.js';
import { AppError } from '../utils/app-error.js';
import { parsePriceHistoryQuery } from '../validators/service-price-history.validator.js';

function billingModeForUnit(unitLabel) {
  const unit = String(unitLabel ?? '').trim().toLowerCase();
  if (unit === 'ngày') return 'PER_DAY';
  if (unit === 'km') return 'PER_KM';
  if (unit === 'tiếng' || unit === '30 phút') return 'PER_UNIT';
  return 'PER_VISIT';
}

function invalid(message = 'Price configuration is invalid') {
  throw new AppError(422, 'VALIDATION_FAILED', message);
}

export function parsePriceVersionInput(value) {
  const allowed = new Set(['expectedVersion', 'amountVnd', 'unitLabel', 'effectiveAt', 'reason']);
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).some(key => !allowed.has(key))
    || [...allowed].some(key => !Object.hasOwn(value, key))) invalid();
  if (!Number.isSafeInteger(value.expectedVersion) || value.expectedVersion < 0
    || !Number.isSafeInteger(value.amountVnd) || value.amountVnd < 0
    || typeof value.unitLabel !== 'string' || value.unitLabel.trim().length < 2 || value.unitLabel.trim().length > 80
    || typeof value.reason !== 'string' || value.reason.trim().length < 3 || value.reason.trim().length > 500
    || typeof value.effectiveAt !== 'string'
    || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value.effectiveAt)) invalid();
  const effectiveAt = new Date(value.effectiveAt);
  if (!Number.isFinite(effectiveAt.getTime())
    || (effectiveAt.toISOString() !== value.effectiveAt
      && effectiveAt.toISOString().replace(/\.000Z$/, 'Z') !== value.effectiveAt)) {
    invalid('Effective time is invalid');
  }
  return {
    expectedVersion: value.expectedVersion, amountVnd: value.amountVnd,
    unitLabel: value.unitLabel.trim(), effectiveAt, reason: value.reason.trim()
  };
}

function serviceObjectId(serviceId) {
  if (!Types.ObjectId.isValid(serviceId)) throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Service not found');
  return new Types.ObjectId(serviceId);
}

function duplicateConflict(error) {
  if (error?.code === 11000) throw new AppError(409, 'VERSION_CONFLICT', 'A price version already exists for this effective time');
  throw error;
}

function priceView(price) {
  return {
    serviceId: price.serviceId.toString(), version: price.version, amountVnd: price.amountVnd,
    currency: price.currency, unitLabel: price.unitLabel, effectiveAt: price.effectiveAt.toISOString()
  };
}

export function createServicePriceService({ connection, PriceVersion, serviceExists, clock = Date.now }) {
  if (!connection?.transaction || !PriceVersion || typeof serviceExists !== 'function'
    || typeof clock !== 'function') throw new TypeError('Service price dependencies are required');

  async function list(serviceId) {
    const id = serviceObjectId(serviceId);
    if (!await serviceExists(id.toString())) throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Service not found');
    const prices = await PriceVersion.find({ serviceId: id }).sort({ effectiveAt: -1 }).lean();
    return prices.map(priceView);
  }

  async function latestVersion(serviceId) {
    const id = serviceObjectId(serviceId);
    const latest = await PriceVersion.findOne({ serviceId: id }).sort({ version: -1 }).lean();
    return latest?.version ?? 0;
  }

  async function getActivePrice(serviceId, at = new Date(clock())) {
    const id = serviceObjectId(serviceId);
    if (!await serviceExists(id.toString())) throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Service not found');
    const price = await PriceVersion.findOne({ serviceId: id, effectiveAt: { $lte: at } })
      .sort({ effectiveAt: -1 }).lean();
    return price ? priceView(price) : null;
  }

  async function createVersion({ serviceId, body, actor }) {
    const id = serviceObjectId(serviceId);
    const input = parsePriceVersionInput(body);
    if (!actor?.userId || !Types.ObjectId.isValid(actor.userId)) {
      throw new AppError(403, 'FORBIDDEN', 'Action is not permitted');
    }
    if (!await serviceExists(id.toString())) throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Service not found');
    try {
      return await connection.transaction(async session => {
        const previous = await PriceVersion.findOne({ serviceId: id }).sort({ version: -1 })
          .session(session).lean();
        if ((previous?.version ?? 0) !== input.expectedVersion) {
          throw new AppError(409, 'VERSION_CONFLICT', 'Price changed before this update was applied');
        }
        const now = new Date(clock());
        const [price] = await PriceVersion.create([{
          changeAudit: createCatalogChange('SERVICE_PRICE_VERSIONED', ['amountVnd', 'currency', 'unitLabel']),
          serviceId: id, version: input.expectedVersion + 1, amountVnd: input.amountVnd,
          currency: 'VND', unitLabel: input.unitLabel, effectiveAt: input.effectiveAt,
          changedBy: new Types.ObjectId(actor.userId), reason: input.reason, recordedAt: now
        }], { session });
        // Initialize an approved base PricingPolicy only when Admin actually saves a price
        // for a service that has no pricing policy yet; never invent a default price.
        if (typeof connection.model === 'function') {
          const { PricingPolicy } = pricingModels(connection);
          const existingPolicy = await PricingPolicy.exists({ serviceId: id }).session(session);
          if (!existingPolicy) {
            const Service = serviceModel(connection);
            const parent = await Service.findById(id).select('presentation.durationMinutes').session(session).lean();
            const billingMode = billingModeForUnit(input.unitLabel);
            const unitMinutes = input.unitLabel.trim().toLowerCase() === '30 phút'
              ? 30
              : (parent?.presentation?.durationMinutes ?? 60);
            await PricingPolicy.create([{
              serviceId: id,
              version: 1,
              status: 'APPROVED',
              effectiveAt: input.effectiveAt,
              approvedAt: now,
              approvedBy: new Types.ObjectId(actor.userId),
              reason: input.reason,
              billingMode,
              unitMinutes,
              maxPets: 1,
              extraPetBps: 0,
              maxSurchargeBps: 13500,
              orderStepVnd: 5000000,
              orderStepBps: 0,
              maxOrderTierBps: 2000,
              groupStrategy: 'MAX',
              comboPerVisitBps: 0,
              comboMaxBps: 0,
              rules: []
            }], { session });
          }
        }
        return priceView(price.toObject());
      }, { readPreference: 'primary', readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
    } catch (error) { duplicateConflict(error); }
  }

  async function getActivePrices(serviceIds, at = new Date(clock())) {
    if (serviceIds.length > 1000) throw new AppError(503, 'CATALOG_SOURCE_LIMIT', 'Catalog exceeds the bounded read budget');
    const rows = await PriceVersion.aggregate([{ $match: { serviceId: { $in: serviceIds.map(serviceObjectId) }, effectiveAt: { $lte: at } } },
      { $sort: { serviceId: -1, effectiveAt: -1 } }, { $group: { _id: '$serviceId', price: { $first: '$$ROOT' } } }]).option({ maxTimeMS: 5000 });
    return new Map(rows.map(row => [String(row._id), priceView(row.price)]));
  }
  async function listHistory(serviceId, query) {
    const id = serviceObjectId(serviceId);
    if (!await serviceExists(id.toString())) throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Service not found');
    const { limit, before } = parsePriceHistoryQuery(query, id.toString());
    let rows, latest;
    try { [rows, latest] = await Promise.all([
      PriceVersion.find({ serviceId: id, ...(before ? { effectiveAt: { $lt: before } } : {}) })
        .sort({ effectiveAt: -1 }).limit(limit + 1)
        .select('serviceId version amountVnd currency unitLabel effectiveAt').maxTimeMS(5000).lean(),
      PriceVersion.findOne({ serviceId: id }).sort({ version: -1 }).select('version').maxTimeMS(5000).lean()
    ]); } catch (error) {
      if (error?.code === 50 || error?.codeName === 'MaxTimeMSExpired') {
        throw new AppError(503, 'PRICE_HISTORY_UNAVAILABLE', 'Price history is temporarily unavailable');
      }
      throw error;
    }
    const prices = rows.slice(0, limit).map(priceView);
    return { prices, latestVersion: latest?.version ?? 0,
      nextCursor: rows.length > limit ? id.toString() + '~' + prices.at(-1).effectiveAt : null };
  }
  return Object.freeze({ list, latestVersion, getActivePrice, getActivePrices, createVersion, listHistory });
}
