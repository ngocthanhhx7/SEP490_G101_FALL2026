import { Types } from 'mongoose';
import { createCatalogChange } from '../models/catalog-change-provenance.model.js';
import { catalogVersionRecord } from '../utils/catalog-version-record.js';
import { AppError } from '../utils/app-error.js';
import { parseServiceTasks } from '../validators/service-tasks.validator.js';
import { normalizeServiceCategory } from '../utils/shop-grooming.js';
import { GROOMING_SLOT_MINUTES } from '../constants/grooming.js';
import { workflowHash } from './care/workflow-snapshot.service.js';

const SERVICE_FIELDS = ['name', 'description', 'scope', 'species', 'state', 'tasks'];
const SPECIES = new Set(['DOG', 'CAT']);
const SERVICE_LOCATIONS = new Set(['HOME', 'FACILITY', 'OUTDOOR']);
const SERVICE_STATES = new Set(['DRAFT', 'ACTIVE', 'INACTIVE', 'ARCHIVED']);
const POLICY_STATES = new Set(['PUBLISHED', 'WITHDRAWN']);
const FACILITY_DEFAULT_DURATION_MINUTES = GROOMING_SLOT_MINUTES;
const isFacilityOnlyLocations = (locations) =>
  Array.isArray(locations) && locations.length > 0 && locations.every((item) => item === 'FACILITY');
const requiresDurationLocations = (locations) =>
  Array.isArray(locations) && locations.some((item) => item === 'HOME' || item === 'OUTDOOR');
function invalid(message = 'Service request is invalid') {
  throw new AppError(422, 'VALIDATION_FAILED', message);
}

function exactKeys(value, allowed, required = []) {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).some((key) => !allowed.has(key)) ||
    Array.from(required).some((key) => !Object.hasOwn(value, key))
  )
    invalid();
}

function stringField(value, min, max, name) {
  if (
    typeof value !== 'string' ||
    value.trim().length < min ||
    value.trim().length > max
  ) {
    invalid(name + ' is invalid');
  }
  return value.trim();
}

function versionNumber(value) {
  if (!Number.isSafeInteger(value) || value < 0)
    invalid('Expected version is invalid');
  return value;
}

function effectiveDate(value) {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value)
  ) {
    invalid('Effective time must be a UTC timestamp');
  }
  const date = new Date(value);
  if (
    !Number.isFinite(date.getTime()) ||
    (date.toISOString() !== value &&
      date.toISOString().replace(/\.000Z$/, 'Z') !== value)
  ) {
    invalid('Effective time is invalid');
  }
  return date;
}

function serviceInput(value, creating = false) {
  const allowed = new Set([
    ...SERVICE_FIELDS,
    'locations',
    'durationMinutes',
    'effectiveAt',
    'reason',
    ...(creating ? ['code'] : ['expectedVersion'])
  ]);
  const required = new Set([
    ...SERVICE_FIELDS.filter(field => field !== 'tasks'),
    'effectiveAt',
    'reason',
    ...(creating ? ['code'] : ['expectedVersion'])
  ]);
  exactKeys(value, allowed, required);
  const name = stringField(value.name, 2, 120, 'Name');
  const description = stringField(value.description, 0, 2000, 'Description');
  const scope = stringField(value.scope, 3, 2000, 'Scope');
  if (
    !Array.isArray(value.species) ||
    value.species.length === 0 ||
    value.species.some((item) => !SPECIES.has(item)) ||
    new Set(value.species).size !== value.species.length
  ) {
    invalid('Choose one or more supported pet species');
  }
  if (!SERVICE_STATES.has(value.state)) invalid('Service state is invalid');
  const parsed = {
    name,
    description,
    scope,
    tasks: parseServiceTasks(value.tasks),
    species: [...value.species].sort(),
    state: value.state,
    effectiveAt: effectiveDate(value.effectiveAt),
    reason: stringField(value.reason, 3, 500, 'Reason')
  };
  if (Object.hasOwn(value, 'locations')) {
    if (
      !Array.isArray(value.locations) ||
      value.locations.length === 0 ||
      value.locations.length > 3 ||
      value.locations.some((item) => !SERVICE_LOCATIONS.has(item)) ||
      new Set(value.locations).size !== value.locations.length
    ) {
      invalid('Choose one or more unique supported service locations');
    }
    parsed.locations = [...value.locations];
  }
  if (Object.hasOwn(value, 'durationMinutes')) {
    if (value.durationMinutes === null) {
      parsed.durationMinutes = null;
    } else if (
      !Number.isSafeInteger(value.durationMinutes) ||
      value.durationMinutes < 1 ||
      value.durationMinutes > 1440
    ) {
      invalid('Duration must be between 1 and 1440 minutes');
    } else {
      parsed.durationMinutes = value.durationMinutes;
    }
  }
  if (creating) {
    if (
      typeof value.code !== 'string' ||
      !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value.code) ||
      value.code.length > 48
    ) {
      invalid(
        'Service code must contain lowercase letters, numbers and single hyphens'
      );
    }
    parsed.code = value.code;
  } else parsed.expectedVersion = versionNumber(value.expectedVersion);
  return parsed;
}

function policyInput(value) {
  exactKeys(
    value,
    new Set([
      'expectedVersion',
      'state',
      'title',
      'body',
      'effectiveAt',
      'reason'
    ]),
    ['expectedVersion', 'state', 'effectiveAt', 'reason']
  );
  if (!POLICY_STATES.has(value.state)) invalid('Policy state is invalid');
  const result = {
    expectedVersion: versionNumber(value.expectedVersion),
    state: value.state,
    effectiveAt: effectiveDate(value.effectiveAt),
    reason: stringField(value.reason, 3, 500, 'Reason')
  };
  if (value.state === 'PUBLISHED') {
    result.title = stringField(value.title, 2, 120, 'Policy title');
    result.body = stringField(value.body, 3, 10000, 'Policy');
  } else if (value.title !== undefined || value.body !== undefined) {
    invalid('Withdrawals cannot replace policy text');
  }
  return result;
}

function validId(id) {
  if (!Types.ObjectId.isValid(id))
    throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Service is unavailable');
  return new Types.ObjectId(id);
}

function conflict(error) {
  if (error?.code === 11000)
    throw new AppError(
      409,
      'VERSION_CONFLICT',
      'A service version already exists for this effective time'
    );
  throw error;
}

async function latest(Model, serviceId, session) {
  let query = Model.findOne({ serviceId }).sort({ version: -1 });
  if (session) query = query.session(session);
  return query.lean();
}

async function effective(Model, serviceId, at) {
  // Unique (serviceId,effectiveAt) makes a version tie impossible and lets the
  // existing unique index serve this point lookup without a blocking sort.
  return Model.findOne({ serviceId, effectiveAt: { $lte: at } })
    .sort({ effectiveAt: -1 })
    .lean();
}

function validatePrice(price) {
  const effectiveAt = new Date(price?.effectiveAt);
  if (
    !price ||
    !Number.isSafeInteger(price.amountVnd) ||
    price.amountVnd < 0 ||
    price.currency !== 'VND' ||
    typeof price.unitLabel !== 'string' ||
    !price.unitLabel.trim() ||
    !Number.isSafeInteger(price.version) ||
    price.version < 1 ||
    !Number.isFinite(effectiveAt.getTime())
  ) {
    throw new AppError(
      503,
      'CATALOG_INTEGRATION_PENDING',
      'Service price is not available'
    );
  }
  return {
    amountVnd: price.amountVnd,
    currency: 'VND',
    unitLabel: price.unitLabel,
    priceVersion: price.version,
    effectiveAt: new Date(price.effectiveAt).toISOString()
  };
}

export function createServiceCatalogService({
  connection,
  Service,
  ServiceVersion,
  PolicyVersion,
  priceProvider,
  catalogSettings,
  publicServicePricing,
  groomingBookingEnabled,
  clock = Date.now
}) {
  if (
    !connection?.transaction ||
    !Service ||
    !ServiceVersion ||
    !PolicyVersion ||
    typeof priceProvider?.getActivePrice !== 'function' ||
    typeof catalogSettings?.isEnabledAt !== 'function' ||
    typeof clock !== 'function'
  ) {
    throw new TypeError('Service catalog dependencies are required');
  }

  async function create({ body, actor }) {
    const input = serviceInput(body, true);
    if (!actor?.userId || !Types.ObjectId.isValid(actor.userId))
      throw new AppError(403, 'FORBIDDEN', 'Action is not permitted');
    try {
      return await connection.transaction(
        async (session) => {
          const now = new Date(clock());
          const effectiveDurationMinutes = Number.isSafeInteger(input.durationMinutes)
            ? input.durationMinutes
            : (isFacilityOnlyLocations(input.locations) ? FACILITY_DEFAULT_DURATION_MINUTES : undefined);
          const hasPresentation = input.locations !== undefined || Number.isSafeInteger(effectiveDurationMinutes);
          const [service] = await Service.create(
            [
              {
                code: input.code,
                createdBy: new Types.ObjectId(actor.userId),
                createdAt: now,
                ...(hasPresentation
                  ? {
                      presentation: {
                        locations: input.locations ?? [],
                        ...(Number.isSafeInteger(effectiveDurationMinutes)
                          ? { durationMinutes: effectiveDurationMinutes }
                          : {}),
                        preparation: [],
                        exclusions: [],
                        faq: [],
                        updatedAt: now
                      }
                    }
                  : {})
              }
            ],
            { session }
          );
          const [version] = await ServiceVersion.create(
            [
              {
                serviceId: service._id,
                changeAudit: createCatalogChange('SERVICE_CREATED', [...SERVICE_FIELDS, 'code']),
                version: 1,
                name: input.name,
                description: input.description,
                scope: input.scope,
                tasks: input.tasks.map((task, index) => ({ ...task, taskId: `service-task-${index + 1}` })),
                species: input.species,
                state: input.state,
                effectiveAt: input.effectiveAt,
                changedBy: new Types.ObjectId(actor.userId),
                reason: input.reason,
                recordedAt: now
              }
            ],
            { session }
          );
          return {
            id: service._id.toString(),
            ...catalogVersionRecord(version),
            serviceId: service._id.toString()
          };
        },
        {
          readPreference: 'primary',
          readConcern: { level: 'snapshot' },
          writeConcern: { w: 'majority' }
        }
      );
    } catch (error) {
      conflict(error);
    }
  }

  async function update({ serviceId, body, actor }) {
    const id = validId(serviceId);
    const input = serviceInput(body, false);
    if (!actor?.userId || !Types.ObjectId.isValid(actor.userId))
      throw new AppError(403, 'FORBIDDEN', 'Action is not permitted');
    try {
      return await connection.transaction(
        async (session) => {
          const service = await Service.findById(id).session(session).lean();
          if (!service)
            throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Service not found');
          const previous = await latest(ServiceVersion, id, session);
          if ((previous?.version ?? 0) !== input.expectedVersion) {
            throw new AppError(
              409,
              'VERSION_CONFLICT',
              'Service changed before this update was applied'
            );
          }
          const now = new Date(clock());
          const [version] = await ServiceVersion.create(
            [
              {
                serviceId: id,
                changeAudit: createCatalogChange('SERVICE_VERSIONED', SERVICE_FIELDS),
                version: input.expectedVersion + 1,
                name: input.name,
                description: input.description,
                scope: input.scope,
                tasks: Object.hasOwn(body, 'tasks')
                  ? input.tasks.map((task, index) => ({ ...task, taskId: `service-task-${index + 1}` }))
                  : (previous?.tasks ?? []),
                species: input.species,
                state: input.state,
                effectiveAt: input.effectiveAt,
                changedBy: new Types.ObjectId(actor.userId),
                reason: input.reason,
                recordedAt: now
              }
            ],
            { session }
          );
          const effectiveLocations = input.locations ?? service.presentation?.locations ?? [];
          const facilityOnly = isFacilityOnlyLocations(effectiveLocations);
          const needsDuration = requiresDurationLocations(effectiveLocations);
          const existingDuration = service.presentation?.durationMinutes;
          const shouldAutoFillFacilityDuration =
            input.state !== 'ARCHIVED' && facilityOnly && !Number.isSafeInteger(existingDuration);
          if (input.locations !== undefined || input.durationMinutes !== undefined || shouldAutoFillFacilityDuration) {
            if (service.presentation) {
              const setFields = { 'presentation.updatedAt': now };
              const unsetFields = {};
              if (input.locations !== undefined) setFields['presentation.locations'] = input.locations;
              if (Number.isSafeInteger(input.durationMinutes)) {
                setFields['presentation.durationMinutes'] = input.durationMinutes;
              } else if (input.durationMinutes === null) {
                if (needsDuration) {
                  unsetFields['presentation.durationMinutes'] = 1;
                } else if (shouldAutoFillFacilityDuration) {
                  setFields['presentation.durationMinutes'] = FACILITY_DEFAULT_DURATION_MINUTES;
                }
              } else if (shouldAutoFillFacilityDuration) {
                setFields['presentation.durationMinutes'] = FACILITY_DEFAULT_DURATION_MINUTES;
              }
              await Service.updateOne(
                { _id: id },
                {
                  $set: setFields,
                  ...(Object.keys(unsetFields).length ? { $unset: unsetFields } : {})
                },
                { session, runValidators: true }
              );
            } else {
              const resolvedDuration = Number.isSafeInteger(input.durationMinutes)
                ? input.durationMinutes
                : (shouldAutoFillFacilityDuration ? FACILITY_DEFAULT_DURATION_MINUTES : undefined);
              await Service.updateOne(
                { _id: id },
                {
                  $set: {
                    presentation: {
                      locations: input.locations ?? [],
                      ...(Number.isSafeInteger(resolvedDuration)
                        ? { durationMinutes: resolvedDuration }
                        : {}),
                      preparation: [],
                      exclusions: [],
                      faq: [],
                      updatedAt: now
                    }
                  }
                },
                { session, runValidators: true }
              );
            }
          }
          return { ...catalogVersionRecord(version), serviceId: id.toString() };
        },
        {
          readPreference: 'primary',
          readConcern: { level: 'snapshot' },
          writeConcern: { w: 'majority' }
        }
      );
    } catch (error) {
      conflict(error);
    }
  }

  async function setPolicy({ serviceId, body, actor }) {
    const id = validId(serviceId);
    const input = policyInput(body);
    if (!actor?.userId || !Types.ObjectId.isValid(actor.userId))
      throw new AppError(403, 'FORBIDDEN', 'Action is not permitted');
    try {
      return await connection.transaction(
        async (session) => {
          const service = await Service.findById(id).session(session).lean();
          if (!service)
            throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Service not found');
          const previous = await latest(PolicyVersion, id, session);
          if ((previous?.version ?? 0) !== input.expectedVersion) {
            throw new AppError(
              409,
              'VERSION_CONFLICT',
              'Service policy changed before this update was applied'
            );
          }
          const now = new Date(clock());
          const [version] = await PolicyVersion.create(
            [
              {
                serviceId: id,
                changeAudit: createCatalogChange('POLICY_VERSIONED', input.state === 'PUBLISHED' ? ['state', 'title', 'body'] : ['state']),
                version: input.expectedVersion + 1,
                state: input.state,
                ...(input.state === 'PUBLISHED'
                  ? { title: input.title, body: input.body }
                  : {}),
                effectiveAt: input.effectiveAt,
                changedBy: new Types.ObjectId(actor.userId),
                reason: input.reason,
                recordedAt: now
              }
            ],
            { session }
          );
          return { ...catalogVersionRecord(version), serviceId: id.toString() };
        },
        {
          readPreference: 'primary',
          readConcern: { level: 'snapshot' },
          writeConcern: { w: 'majority' }
        }
      );
    } catch (error) {
      conflict(error);
    }
  }

  async function listAdmin({ includePolicyText = false } = {}) {
    const services = await Service.find({}).select('code presentation photos photosVersion').sort({ code: 1 }).limit(1001).lean();
    if (services.length > 1000) throw new AppError(503, 'CATALOG_SOURCE_LIMIT', 'Catalog exceeds the bounded read budget');
    const ids = services.map((service) => service._id);
    const at = new Date(clock());
    const grouped = (Model, filter, sort) =>
      Model.aggregate([
        { $match: { serviceId: { $in: ids }, ...filter } },
        { $sort: { serviceId: -1, ...sort } },
        { $group: { _id: '$serviceId', current: { $first: '$$ROOT' } } },
        { $replaceRoot: { newRoot: '$current' } }
      ]).option({ maxTimeMS: 2000 });
    const [versionRows, policyRows, latestRows] = await Promise.all([
      grouped(ServiceVersion, {}, { version: -1 }),
      grouped(
        PolicyVersion,
        { effectiveAt: { $lte: at } },
        { effectiveAt: -1 }
      ),
      grouped(PolicyVersion, {}, { version: -1 })
    ]);
    const map = (rows) =>
      new Map(rows.map((row) => [row.serviceId.toString(), row]));
    const versions = map(versionRows),
      policies = map(policyRows),
      latestPolicies = map(latestRows);
    const output = [];
    const prices = typeof priceProvider.getActivePrices === 'function'
      ? await priceProvider.getActivePrices(ids.map(String), at) : null;
    for (const service of services) {
      const key = service._id.toString();
      const version = versions.get(key),
        currentPolicy = policies.get(key),
        latestPolicyVersion = latestPolicies.get(key);
      if (!version) continue;
      const policy =
        currentPolicy?.state === 'PUBLISHED'
          ? {
              version: currentPolicy.version,
              state: currentPolicy.state,
              title: currentPolicy.title,
              ...(includePolicyText ? { body: currentPolicy.body } : {}),
              effectiveAt: currentPolicy.effectiveAt.toISOString()
            }
          : currentPolicy
            ? {
                version: currentPolicy.version,
                state: currentPolicy.state,
                effectiveAt: currentPolicy.effectiveAt.toISOString()
              }
            : null;
      output.push({
        id: service._id.toString(),
        code: service.code,
        version: version.version,
        name: version.name,
        description: version.description,
        scope: version.scope,
        tasks: version.tasks ?? [],
        species: version.species,
        state: version.state,
        effectiveAt: version.effectiveAt.toISOString(),
        latestPolicyVersion: latestPolicyVersion?.version ?? 0,
        locations: service.presentation?.locations ?? [],
        durationMinutes: service.presentation?.durationMinutes ?? null,
        photosVersion: service.photosVersion ?? 0,
        photos: (service.photos ?? []).map(({ url, alt, role, position }) => ({
          url,
          ...(alt ? { alt } : {}),
          role,
          ...(position ? { position } : {})
        })),
        policy,
        ...(prices ? { price: prices.get(key) ?? null } : {})
      });
    }
    return output;
  }

  async function publicList({ at = new Date(clock()), workflowFor } = {}) {
    if (workflowFor !== undefined && (typeof workflowFor !== 'string' || !/^[a-f0-9]{24}$/.test(workflowFor)))
      invalid('Invalid service workflow selection');
    if (!(await catalogSettings.isEnabledAt(at)))
      return { available: false, services: [] };
    const serviceDetails = await Service.find({}).select('code presentation photos').limit(1001).lean();
    if (serviceDetails.length > 1000) throw new AppError(503, 'CATALOG_SOURCE_LIMIT', 'Catalog exceeds the bounded read budget');
    const parentIds = serviceDetails.map(service => service._id);
    // Select the effective state before filtering ACTIVE so retirement cannot
    // resurrect an older active service; return one row per service, not history.
    const latest = ids => [
      { $match: { serviceId: ids, effectiveAt: { $lte: at } } },
      { $sort: { serviceId: -1, effectiveAt: -1 } },
      { $group: { _id: '$serviceId', current: { $first: '$$ROOT' } } },
      { $replaceRoot: { newRoot: '$current' } }
    ];
    const versions = await ServiceVersion.aggregate([
      ...latest({ $in: parentIds }),
      // Do not conceal orphan errors while optimizing valid parent traversal.
      // This disjoint index-range branch keeps the former ACTIVE/PUBLISHED
      // missing-parent 404 and does not scan each parent's historical rows.
      { $unionWith: { coll: ServiceVersion.collection.name, pipeline: [...latest({ $nin: parentIds }), { $limit: 1001 }] } }
    ]).option({ maxTimeMS: 5000 });
    if (versions.length > 1000) throw new AppError(503, 'CATALOG_SOURCE_LIMIT', 'Catalog exceeds the bounded read budget');
    const current = new Map();
    for (const version of versions)
      if (!current.has(version.serviceId.toString()))
        current.set(version.serviceId.toString(), version);
    const serviceIds = [...current.values()].map(
      (version) => version.serviceId
    );
    const knownParents = new Set(parentIds.map(String)), unknownParents = serviceIds.filter(id => !knownParents.has(String(id)));
    if (unknownParents.length) {
      // A parent may have been created after the initial read; preserve the
      // existing non-snapshot read contract before classifying it as missing.
      serviceDetails.push(...await Service.find({ _id: { $in: unknownParents } }).select('code presentation photos').limit(1001).lean());
      if (serviceDetails.length > 1000) throw new AppError(503, 'CATALOG_SOURCE_LIMIT', 'Catalog exceeds the bounded read budget');
    }
    const codes = new Map(
      serviceDetails.map((service) => [service._id.toString(), service.code])
    );
    const presentations = serviceDetails.filter(service => service.presentation)
      .map(service => ({ ...service.presentation, serviceId: service._id }));
    const photoMap = new Map(
      serviceDetails
        .filter(service => Array.isArray(service.photos) && service.photos.length > 0)
        .map(service => [
          service._id.toString(),
          service.photos.map(({ url, alt, role, position }) => ({
            url,
            ...(alt ? { alt } : {}),
            role,
            ...(position ? { position } : {})
          }))
        ])
    );
    const detailMap = new Map(
      presentations.map((item) => {
        const category = normalizeServiceCategory(item.category);
        return [
          item.serviceId.toString(),
          {
            locations: item.locations ?? [],
            preparation: item.preparation,
            ...(category ? { category } : {}),
            ...(item.durationMinutes ? { durationMinutes: item.durationMinutes } : {}),
            exclusions: item.exclusions,
            faq: item.faq.map(({ question, answer }) => ({ question, answer }))
          }
        ];
      })
    );
    // Select the effective policy before testing PUBLISHED: a withdrawal must
    // not resurrect an older published version. Fetch once for the whole list.
    const policyRows = await PolicyVersion.aggregate([
      { $match: { serviceId: { $in: serviceIds }, effectiveAt: { $lte: at } } },
      { $sort: { serviceId: -1, effectiveAt: -1 } },
      { $group: { _id: '$serviceId', current: { $first: '$$ROOT' } } }
    ]).option({ maxTimeMS: 5000 });
    const policies = new Map(policyRows.map(row => [String(row._id), row.current]));
    const prices = typeof priceProvider.getActivePrices === 'function'
      ? await priceProvider.getActivePrices(serviceIds.map(String), at) : null;
    const services = [];
    for (const version of current.values()) {
      if (version.state !== 'ACTIVE') continue;
      const policy = policies.get(String(version.serviceId));
      if (!policy || policy.state !== 'PUBLISHED') continue;
      if (!codes.has(String(version.serviceId))) {
        throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Service not found');
      }
      const price = prices ? prices.get(String(version.serviceId))
        : await priceProvider.getActivePrice(version.serviceId.toString(), at);
      if (!price) continue;
      const rawDetails = detailMap.get(version.serviceId.toString());
      const servicePhotos = photoMap.get(version.serviceId.toString());
      const unit = String(price.unitLabel ?? '').trim().toLowerCase();
      const needsHomeDuration = rawDetails?.locations?.some(loc => loc === 'HOME' || loc === 'OUTDOOR')
        && unit !== 'ngày' && unit !== 'km';
      const details = (rawDetails || servicePhotos)
        ? {
            preparation: [],
            exclusions: [],
            faq: [],
            ...(rawDetails ?? {}),
            ...(servicePhotos ? { photos: servicePhotos } : {}),
            ...(needsHomeDuration && !Number.isSafeInteger(rawDetails?.durationMinutes)
              ? { durationMinutes: null }
              : {})
          }
        : undefined;
      services.push({
        ...(typeof groomingBookingEnabled === 'boolean' ? { groomingBookingEnabled } : {}),
        id: version.serviceId.toString(),
        code: codes.get(version.serviceId.toString()),
        version: version.version,
        name: version.name,
        description: version.description,
        scope: version.scope,
        tasks: (version.tasks ?? []).map(({ label, required }) => ({ label, required })),
        species: version.species,
        ...(details ? { details } : {}),
        policy: {
          version: policy.version,
          title: policy.title,
          body: policy.body,
          effectiveAt: policy.effectiveAt.toISOString()
        },
        price: validatePrice(price)
      });
    }
    const selected = services.find(service => service.id === workflowFor);
    if (selected) {
      if (publicServicePricing) {
        selected.pricingDetails = await publicServicePricing(selected, at,
          { ...selected.price, version: selected.price.priceVersion });
      }
      const parent = await Service.findById(selected.id).select('workflowPublished').maxTimeMS(2000).lean();
      const published = parent?.workflowPublished;
      if (Array.isArray(published?.definition?.steps) && workflowHash(published.definition) === published.hash) {
        const steps = published.definition.steps.filter(step => step.customerVisible === true).map(step => ({
          phase: step.phase, title: step.title, instructions: step.instructions,
          species: step.species, locations: step.locations
        }));
        if (steps.length) selected.careWorkflow = { steps };
      }
    }
    return {
      available: true,
      services: services.sort((left, right) =>
        left.name.localeCompare(right.name, 'vi')
      )
    };
  }

  async function bookableSnapshot(serviceId, at = new Date(clock())) {
    const id = validId(serviceId);
    if (!(await catalogSettings.isEnabledAt(at)))
      throw new AppError(
        409,
        'SERVICE_UNAVAILABLE',
        'Service is not available for new bookings'
      );
    const version = await effective(ServiceVersion, id, at);
    if (!version || version.state !== 'ACTIVE')
      throw new AppError(
        409,
        'SERVICE_UNAVAILABLE',
        'Service is not available for new bookings'
      );
    const policy = await effective(PolicyVersion, id, at);
    if (!policy || policy.state !== 'PUBLISHED')
      throw new AppError(
        409,
        'SERVICE_UNAVAILABLE',
        'Service policy is not available'
      );
    const price = await priceProvider.getActivePrice(id.toString(), at);
    if (!price)
      throw new AppError(
        409,
        'SERVICE_UNAVAILABLE',
        'Service price is not available'
      );
    const service = await Service.findById(id).select('code').lean();
    if (!service)
      throw new AppError(
        409,
        'SERVICE_UNAVAILABLE',
        'Service is not available for new bookings'
      );
    const serviceSnapshot = Object.freeze({
      id: id.toString(),
      code: service.code,
      version: version.version,
      name: version.name,
      description: version.description,
      scope: version.scope,
      tasks: Object.freeze((version.tasks ?? []).map(({ taskId, label, required }) => Object.freeze({ taskId, label, required }))),
      species: Object.freeze([...version.species])
    });
    const policySnapshot = Object.freeze({
      version: policy.version,
      title: policy.title,
      body: policy.body,
      effectiveAt: policy.effectiveAt.toISOString()
    });
    return Object.freeze({
      service: serviceSnapshot,
      policy: policySnapshot,
      price: Object.freeze(validatePrice(price)),
      capturedAt: new Date(at).toISOString()
    });
  }

  return Object.freeze({
    create,
    update,
    setPolicy,
    listAdmin,
    publicList,
    bookableSnapshot
  });
}
