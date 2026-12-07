import { Types } from 'mongoose';
import { AppError } from '../../utils/app-error.js';
import { createCatalogChange } from '../../models/catalog-change-provenance.model.js';
import { serviceModel } from '../../models/service.model.js';
import { serviceVersionModel } from '../../models/service-version.model.js';

const ALLOWED = new Set(['HOME', 'FACILITY', 'OUTDOOR']);
const requiresDuration = list => Array.isArray(list) && list.some(value => value === 'HOME' || value === 'OUTDOOR');
export function validateServiceLocations(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)
    || Object.keys(body).some(key => !['locations', 'expectedVersion', 'reason', 'durationMinutes'].includes(key))
    || !Number.isSafeInteger(body.expectedVersion) || body.expectedVersion < 0
    || !Array.isArray(body.locations) || body.locations.length === 0 || body.locations.length > 3
    || body.locations.some(value => !ALLOWED.has(value))
    || new Set(body.locations).size !== body.locations.length
    || typeof body.reason !== 'string' || body.reason.trim().length < 3 || body.reason.trim().length > 500) {
    throw new AppError(422, 'VALIDATION_FAILED', 'Select at least one unique supported service location and give a reason');
  }
  const parsed = { expectedVersion: body.expectedVersion, locations: [...body.locations], reason: body.reason.trim() };
  if (Object.hasOwn(body, 'durationMinutes')) {
    if (!Number.isSafeInteger(body.durationMinutes) || body.durationMinutes < 1 || body.durationMinutes > 1440) {
      throw new AppError(422, 'VALIDATION_FAILED', 'Duration must be between 1 and 1440 minutes');
    }
    parsed.durationMinutes = body.durationMinutes;
  }
  return parsed;
}

export function createServiceLocationManagement({ connection, clock = Date.now }) {
  const Service = serviceModel(connection), Version = serviceVersionModel(connection);
  return Object.freeze({
    async update(actor, serviceId, body) {
      if (actor?.state !== 'ACTIVE' || !actor.roles?.includes('ADMIN') || !Types.ObjectId.isValid(actor.userId))
        throw new AppError(403, 'FORBIDDEN', 'Admin required');
      if (!Types.ObjectId.isValid(serviceId)) throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Service unavailable');
      const input = validateServiceLocations(body), id = new Types.ObjectId(serviceId);
      try {
        return await connection.transaction(async session => {
          const parent = await Service.findById(id).session(session).lean();
          if (!parent) throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Service unavailable');
          const latest = await Version.findOne({ serviceId: id })
            .sort({ version: -1 }).session(session).lean();
          if (!latest || latest.version !== input.expectedVersion)
            throw new AppError(409, 'VERSION_CONFLICT', 'Service changed before this update');
          const time = new Date(clock());
          if (latest.effectiveAt > time)
            throw new AppError(409, 'SERVICE_CHANGE_SCHEDULED', 'Wait until the scheduled service change is effective');
          const previousLocations = parent.presentation?.locations ?? [];
          const previouslyRequiredDuration = requiresDuration(previousLocations);
          const nowRequiresDuration = requiresDuration(input.locations);
          const mustConfirmDuration = !previouslyRequiredDuration && nowRequiresDuration;
          if (mustConfirmDuration && !Number.isSafeInteger(input.durationMinutes)) {
            throw new AppError(422, 'VALIDATION_FAILED', 'Duration must be between 1 and 1440 minutes');
          }
          // The version tracks the admin modification and expires any in-flight
          // quotes, while already saved visits keep their embedded location.
          const changedFields = Number.isSafeInteger(input.durationMinutes)
            ? ['presentation.locations', 'presentation.durationMinutes']
            : ['presentation.locations'];
          const [newVersion] = await Version.create([{
            changeAudit: createCatalogChange('SERVICE_VERSIONED', changedFields),
            serviceId: id, version: latest.version + 1, name: latest.name,
            description: latest.description, scope: latest.scope,
            species: latest.species, state: latest.state,
            effectiveAt: time, changedBy: new Types.ObjectId(actor.userId),
            reason: input.reason, recordedAt: time
          }], { session });
          const filter = parent.presentation
            ? { _id: id, 'presentation.updatedAt': parent.presentation.updatedAt }
            : { _id: id, presentation: { $exists: false } };
          const changes = parent.presentation
            ? {
                'presentation.locations': input.locations,
                ...(Number.isSafeInteger(input.durationMinutes) ? { 'presentation.durationMinutes': input.durationMinutes } : {}),
                'presentation.updatedAt': time
              }
            : {
                presentation: {
                  locations: input.locations,
                  ...(Number.isSafeInteger(input.durationMinutes) ? { durationMinutes: input.durationMinutes } : {}),
                  preparation: [], exclusions: [], faq: [], updatedAt: time
                }
              };
          const result = await Service.updateOne(filter,
            { $set: changes },
            { session, runValidators: true });
          if (result.matchedCount !== 1) throw new AppError(409, 'VERSION_CONFLICT', 'Service presentation changed before this update');
          return {
            serviceId: String(id), version: newVersion.version,
            locations: input.locations,
            ...(Number.isSafeInteger(input.durationMinutes) ? { durationMinutes: input.durationMinutes } : {}),
            updatedAt: time.toISOString()
          };
        }, { readPreference: 'primary', readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
      } catch (error) {
        if (error?.code === 11000) throw new AppError(409, 'VERSION_CONFLICT', 'Concurrent service update');
        throw error;
      }
    }
  });
}
