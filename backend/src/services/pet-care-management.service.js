import {
  exact,
  fail,
  number,
  point,
  id,
  digest
} from '../validators/pet-care.validator.js';
import { addressContactInput, careProfileInput } from '../validators/customer-care.validator.js';
import { randomUUID } from 'node:crypto';
import { Types } from 'mongoose';
import { userModel } from '../models/user.model.js';
import {
  GROOMING_BLOCKING_APPOINTMENT_STATUSES,
  GROOMING_RELEASED_PET_STATUS
} from '../constants/grooming.js';
import { isAddressWithinOperationalCoverage } from '../utils/service-area-bounds.js';

const FINISHED_VISIT_STATES = ['COMPLETED', 'CANCELLED', 'STAFF_CLOSED', 'SUPERSEDED'];
const FINISHED_BOOKING_STATES_LIST = ['COMPLETED', 'CANCELLED', 'CLOSED', 'PAYMENT_EXPIRED'];
const FINISHED_BOOKING_STATES = new Set(FINISHED_BOOKING_STATES_LIST);

const idVariants = ids => [...new Set(ids.map(String))].flatMap(value =>
  Types.ObjectId.isValid(value) ? [new Types.ObjectId(value), value] : [value]);

const text = (value, max = 100) => {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    value.length > max ||
    /[\x00-\x1f\x7f]/.test(value)
  )
    fail('VALIDATION_FAILED', 'Invalid text');
  return value.trim();
};

export function createPetCareManagement({ repository, clock = Date.now, coverageAreas = [] }) {
  const { models } = repository;
  async function command(ownerId, operation, key, body, execute) {
    id(ownerId);
    if (typeof key !== 'string' || !/^[A-Za-z0-9_:-]{8,128}$/.test(key)) fail('VALIDATION_FAILED', 'Idempotency key required');
    const commandId = digest([ownerId, operation, key]), fingerprint = digest(body);
    for (let attempt = 0; ; attempt++) {
      const session = await repository.connection.startSession();
      try {
        // Plain command results need no Mongoose document rollback tracking.
        return await session.withTransaction(async () => {
          const previous = await models.PetCareCommand.findById(commandId).session(session).lean();
          if (previous) {
            if (previous.fingerprint !== fingerprint) fail('IDEMPOTENCY_KEY_REUSED', 'Command key reused', 409);
            return previous.result;
          }
          const result = await execute(session);
          await models.PetCareCommand.create([{ _id: commandId, fingerprint, result }], { session });
          return result;
        }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
      } catch (error) { if (error.code !== 11000 || attempt >= 2) throw error; }
      finally { await session.endSession(); }
    }
  }
  const petView = doc => ({
    ...doc,
    id: String(doc._id),
    _id: undefined,
    ownerId: undefined,
    vaccinationStatus: doc.vaccinationStatus ?? 'UNKNOWN',
    lastVaccinationDate: doc.lastVaccinationDate ?? null
  });
  const addressView = doc => ({ id: String(doc._id), label: doc.label, location: doc.location,
    contactName: doc.contactName ?? '', contactPhone: doc.contactPhone ?? '',
    areaCode: doc.areaCode, coordinates: doc.point?.coordinates, pointConfirmedAt: doc.pointConfirmedAt,
    privateAccessNotes: doc.privateAccessNotes ?? '', version: doc.version, state: doc.state });
  const addressCoverageStatus = (row, served) => {
    const withinServiceBounds = isAddressWithinOperationalCoverage(row);
    return {
      areaLabel: served.get(row.areaCode) ?? null,
      served: served.has(row.areaCode) && Boolean(row.pointConfirmedAt) && withinServiceBounds,
      outOfServiceBounds: !withinServiceBounds
    };
  };
  async function findActiveBookingsByResource(kind, ownerId, resourceIds, { session = null, singleCheck = false } = {}) {
    const result = new Map(resourceIds.map(value => [String(value), new Map()]));
    const db = repository.connection?.db;
    if (!resourceIds.length || typeof db?.collection !== 'function') return result;
    const variants = idVariants(resourceIds);
    const ownerVariants = ownerId ? idVariants([ownerId]) : [];
    const customerFilter = ownerVariants.length ? { customerId: { $in: ownerVariants } } : {};
    const idSet = new Set(resourceIds.map(String));
    const options = { ...(session ? { session } : {}), maxTimeMS: 2000 };
    const visitFilter = {
      ...customerFilter,
      ...(kind === 'pet'
        ? { petIds: { $in: variants } }
        : { $or: [{ addressId: { $in: variants } }, { 'snapshots.pickup.addressId': { $in: variants } }] }),
      state: { $nin: FINISHED_VISIT_STATES }
    };
    const groomingFilter = {
      ...customerFilter,
      status: { $in: [...GROOMING_BLOCKING_APPOINTMENT_STATUSES] },
      ...(kind === 'pet'
        ? { pets: { $elemMatch: { petId: { $in: variants }, status: { $ne: GROOMING_RELEASED_PET_STATUS } } } }
        : { 'pickup.addressId': { $in: variants } })
    };
    const visitsCollection = db.collection('visits');
    const groomingCollection = db.collection('groomingappointments');
    if (singleCheck) {
      if (typeof visitsCollection?.aggregate === 'function') {
        const matched = await visitsCollection.aggregate([
          { $match: visitFilter },
          {
            $lookup: {
              from: 'bookings',
              localField: 'bookingId',
              foreignField: '_id',
              pipeline: [{ $project: { state: 1 } }],
              as: 'booking'
            }
          },
          { $match: { 'booking.state': { $nin: FINISHED_BOOKING_STATES_LIST } } },
          { $limit: 1 },
          { $project: { _id: 1, bookingId: 1 } }
        ], options).toArray();
        if (matched.length > 0) {
          const entry = { id: String(matched[0].bookingId ?? matched[0]._id), code: null };
          result.get(String(resourceIds[0])).set(entry.id, entry);
          return result;
        }
      } else if (options.session && typeof visitsCollection?.findOne === 'function') {
        const visit = await visitsCollection.findOne(visitFilter, options);
        if (visit) {
          const bookingsCol = db.collection('bookings');
          const booking = visit.bookingId && typeof bookingsCol?.findOne === 'function'
            ? await bookingsCol.findOne({ _id: visit.bookingId }, options)
            : null;
          if (!booking || !FINISHED_BOOKING_STATES.has(booking.state)) {
            const entry = { id: String(visit.bookingId ?? visit._id), code: booking?.bookingCode ?? booking?.code ?? null };
            result.get(String(resourceIds[0])).set(entry.id, entry);
            return result;
          }
        }
      }
      if (typeof groomingCollection?.findOne === 'function') {
        const appt = await groomingCollection.findOne(groomingFilter, { ...options, projection: { _id: 1, code: 1 } });
        if (appt) {
          result.get(String(resourceIds[0])).set(String(appt._id), { id: String(appt._id), code: appt.code ?? null });
        }
      }
      return result;
    }

    if (typeof visitsCollection?.aggregate === 'function') {
      const resourceExpr = kind === 'pet' ? '$petIds' : ['$addressId', '$snapshots.pickup.addressId'];
      const rows = await visitsCollection.aggregate([
        { $match: visitFilter },
        { $project: { bookingKey: { $ifNull: ['$bookingId', '$_id'] }, bookingId: 1, resourceIds: resourceExpr } },
        { $unwind: '$resourceIds' },
        { $match: { resourceIds: { $in: variants } } },
        { $group: { _id: { resourceId: '$resourceIds', bookingKey: '$bookingKey' }, bookingId: { $first: '$bookingId' } } },
        {
          $lookup: {
            from: 'bookings',
            localField: 'bookingId',
            foreignField: '_id',
            pipeline: [{ $project: { state: 1, bookingCode: 1, code: 1 } }],
            as: 'booking'
          }
        },
        { $match: { 'booking.state': { $nin: FINISHED_BOOKING_STATES_LIST } } },
        { $project: { _id: 0, resourceId: '$_id.resourceId', bookingKey: '$_id.bookingKey', booking: { $arrayElemAt: ['$booking', 0] } } }
      ], options).toArray();
      for (const row of rows) {
        const matchedId = String(row.resourceId);
        if (!idSet.has(matchedId)) continue;
        const entry = {
          id: String(row.bookingKey),
          code: row.booking?.bookingCode ?? row.booking?.code ?? null
        };
        result.get(matchedId).set(entry.id, entry);
      }
    }
    if (typeof groomingCollection?.find === 'function') {
      const groomingProjection = kind === 'pet'
        ? { code: 1, 'pets.petId': 1, 'pets.status': 1 }
        : { code: 1, 'pickup.addressId': 1 };
      const appointments = await groomingCollection
        .find(groomingFilter, { ...options, projection: groomingProjection })
        .toArray();
      for (const appt of appointments) {
        const entry = { id: String(appt._id), code: appt.code ?? null };
        const matchedIds = kind === 'pet'
          ? (appt.pets ?? []).filter(pet => pet.status !== GROOMING_RELEASED_PET_STATUS).map(pet => String(pet.petId))
          : appt.pickup?.addressId ? [String(appt.pickup.addressId)] : [];
        for (const matchedId of matchedIds) {
          if (idSet.has(matchedId)) result.get(matchedId).set(entry.id, entry);
        }
      }
    }
    return result;
  }
  const activeBookingMeta = (activeMap, resourceId) => {
    const activeBookings = [...(activeMap.get(String(resourceId))?.values() ?? [])];
    return { hasActiveBooking: activeBookings.length > 0, activeBookings };
  };
  async function addressValues(body, requireContact = false) {
    point(body.coordinates); text(body.label); text(body.location, 500); text(body.areaCode, 80);
    const activeCoverage = typeof coverageAreas === 'function' ? await coverageAreas() : coverageAreas;
    if ((typeof coverageAreas === 'function' || activeCoverage.length) && !activeCoverage.some(row => row.code === body.areaCode && row.enabled !== false)) fail('VALIDATION_FAILED', 'Choose a supported work area');
    if (body.pointConfirmed !== true) fail('ADDRESS_CONFIRMATION_REQUIRED', 'Confirm the map pin');
    if (!isAddressWithinOperationalCoverage({ coordinates: body.coordinates, areaCode: body.areaCode })) {
      fail('ADDRESS_OUT_OF_SERVICE_AREA', 'Rất tiếc, chúng tôi chưa phục vụ địa chỉ này.', 422);
    }
    if (body.privateAccessNotes !== undefined && (typeof body.privateAccessNotes !== 'string' || body.privateAccessNotes.length > 1000)) fail('VALIDATION_FAILED', 'Invalid access notes');
    return { label: body.label.trim(), location: body.location.trim(), areaCode: body.areaCode, ...addressContactInput(body, { requirePhone: requireContact, requireName: requireContact }),
      privateAccessNotes: body.privateAccessNotes ?? '', point: { type: 'Point', coordinates: body.coordinates },
      pointConfirmedAt: new Date(clock()) };
  }
  async function petValues(body, keepZeroAge = false) {
    text(body.name); text(body.breedCode, 80); number(body.weightKg, 0.1, 150);
    if (!['DOG', 'CAT'].includes(body.species) || typeof body.careNeedsConfirmed !== 'boolean') fail('VALIDATION_FAILED', 'Invalid pet');
    if (!body.careNeedsConfirmed) fail('PET_CONFIRMATION_REQUIRED', 'Confirm pet information');
    const traits = body.traits ?? [];
    if (!Array.isArray(traits) || traits.length > 20 || new Set(traits).size !== traits.length) fail('VALIDATION_FAILED', 'Invalid traits');
    traits.forEach(t => text(t, 80));
    const [breed, count] = await Promise.all([
      models.PetBreed.exists({ code: body.breedCode, species: body.species, active: true }),
      models.PetTrait.countDocuments({ code: { $in: traits }, species: body.species, active: true })
    ]);
    if (!breed || count !== traits.length) fail('VALIDATION_FAILED', 'Unknown breed or trait');
    return { name: body.name.trim(), species: body.species, breedCode: body.breedCode, weightKg: body.weightKg,
      traits, careNeedsConfirmed: body.careNeedsConfirmed, ...careProfileInput(body, { now: clock(), keepZeroAge }) };
  }
  async function assertNewAddress(ownerId, values, session) {
    // Serialize creates per owner so concurrent transactions cannot both pass the duplicate check.
    const guard = await userModel(repository.connection).updateOne({ _id: ownerId }, { $inc: { addressGuard: 1 } }, { session });
    if (!guard.matchedCount) fail('UNAUTHENTICATED', 'Account unavailable', 401);
    const phone = value => value.trim().replace(/^0/u, '+84');
    const normalize = value => String(value ?? '').normalize('NFC').trim().replace(/\s+/gu, ' ').toLocaleLowerCase('vi');
    const domestic = values.contactPhone.replace(/^\+84/u, '0');
    const candidates = await models.CustomerAddress.find({ ownerId, state: 'ACTIVE', profileHidden: { $ne: true },
      contactPhone: { $in: [domestic, phone(values.contactPhone)] } })
      .select('+location').session(session).maxTimeMS(5000).lean();
    if (candidates.some(row => normalize(row.location) === normalize(values.location)))
      fail('ADDRESS_ALREADY_SAVED', 'Địa chỉ này đã được lưu', 409);
  }
  const petKeys = ['name', 'species', 'breedCode', 'weightKg', 'traits', 'careNeedsConfirmed', 'ageMonths', 'sex', 'vaccinationStatus', 'lastVaccinationDate', 'careProfile'];
  const addressKeys = ['label', 'location', 'coordinates', 'areaCode', 'pointConfirmed', 'privateAccessNotes', 'contactName', 'contactPhone'];
  return {
    async catalog() {
      const [breeds, traits] = await Promise.all([
        models.PetBreed.find({ active: true })
          .select('code name species -_id')
          .sort({ species: 1, name: 1 })
          .limit(200)
          .lean(),
        models.PetTrait.find({ active: true })
          .select('code label species explanation -_id')
          .sort({ code: 1 })
          .limit(100)
          .lean()
      ]);
      const activeCoverage = typeof coverageAreas === 'function' ? await coverageAreas() : coverageAreas;
      return { breeds, traits, workAreas: activeCoverage.filter(row => row.level !== 'PROVINCE' && row.enabled !== false).map(({ code, label }) => ({ code, label })) };
    },
    async listPets(ownerId) {
      const rows = await models.Pet.find({ ownerId, state: 'ACTIVE' })
        .sort({ _id: 1 })
        .limit(100)
        .lean();
      const activeMap = await findActiveBookingsByResource('pet', ownerId, rows.map(row => String(row._id)));
      return rows.map(row => ({ ...petView(row), ...activeBookingMeta(activeMap, row._id) }));
    },
    async listAddresses(ownerId, management = false, includeCounter = false) {
      const activeCoverage = typeof coverageAreas === 'function' ? await coverageAreas() : coverageAreas;
      const served = new Map(activeCoverage.filter(row => row.enabled !== false).map(row => [row.code, row.label]));
      const rows = await models.CustomerAddress.find({ ownerId, state: 'ACTIVE',
        ...(includeCounter ? {} : { profileHidden: { $ne: true } }) })
        .select(management ? '+location +point +privateAccessNotes +contactName +contactPhone' : 'label +point areaCode version pointConfirmedAt')
        .sort({ _id: 1 })
        .limit(100)
        .lean();
      if (!management) {
        return rows.map(row => {
          const status = addressCoverageStatus(row, served);
          const safeRow = { ...row };
          delete safeRow.point;
          delete safeRow.location;
          return { ...safeRow, ...status };
        });
      }
      const activeMap = await findActiveBookingsByResource('address', ownerId, rows.map(row => String(row._id)));
      return rows.map(row => ({
        ...addressView(row),
        ...addressCoverageStatus(row, served),
        ...activeBookingMeta(activeMap, row._id)
      }));
    },
    async createPet(ownerId, body, key, counterCart) {
      if (key) {
        exact(body, petKeys, ['name', 'species', 'breedCode', 'weightKg', 'careNeedsConfirmed']);
        return command(ownerId, 'CREATE_PET', key, counterCart ? { ...body, counterCart } : body, async session => {
          const values = await petValues(body);
          const [doc] = await models.Pet.create([{ ...values, ownerId, state: 'ACTIVE', version: 0, ...(counterCart ? { counterCart } : {}) }], { session });
          return { id: String(doc._id), version: 0 };
        });
      }
      exact(
        body,
        [
          'name',
          'species',
          'breedCode',
          'weightKg',
          'traits',
          'careNeedsConfirmed'
        ],
        ['name', 'species', 'breedCode', 'weightKg', 'careNeedsConfirmed']
      );
      text(body.name);
      text(body.breedCode, 80);
      number(body.weightKg, 0.1, 150);
      if (
        !['DOG', 'CAT'].includes(body.species) ||
        typeof body.careNeedsConfirmed !== 'boolean'
      )
        fail('VALIDATION_FAILED', 'Invalid pet');
      if (!body.careNeedsConfirmed)
        fail('PET_CONFIRMATION_REQUIRED', 'Confirm pet information');
      const traits = body.traits ?? [];
      if (
        !Array.isArray(traits) ||
        traits.length > 20 ||
        new Set(traits).size !== traits.length
      )
        fail('VALIDATION_FAILED', 'Invalid traits');
      traits.forEach((t) => text(t, 80));
      const [breed, count] = await Promise.all([
        models.PetBreed.exists({
          code: body.breedCode,
          species: body.species,
          active: true
        }),
        models.PetTrait.countDocuments({
          code: { $in: traits },
          species: body.species,
          active: true
        })
      ]);
      if (!breed || count !== traits.length)
        fail('VALIDATION_FAILED', 'Unknown breed or trait');
      const doc = await models.Pet.create({
        ...body,
        traits,
        ownerId,
        state: 'ACTIVE',
        version: 0
      });
      return { id: String(doc._id), version: 0 };
    },
    async createAddress(ownerId, body, key) {
      exact(body, addressKeys, ['label', 'location', 'coordinates', 'areaCode', 'pointConfirmed']);
      return command(ownerId, 'CREATE_ADDRESS', key ?? randomUUID(), body, async session => {
        const values = await addressValues(body, true);
        await assertNewAddress(ownerId, values, session);
        const [doc] = await models.CustomerAddress.create([{ ...values, ownerId, version: 0 }], { session });
        return { id: String(doc._id), version: 0 };
      });
    },
    async createCounterAddress(ownerId, body, key, staffId) {
      id(staffId);
      exact(body, addressKeys, ['label', 'location', 'coordinates', 'areaCode', 'pointConfirmed']);
      return command(ownerId, 'CREATE_COUNTER_ADDRESS', key, { ...body, staffId }, async session => {
        const values = await addressValues(body);
        const [doc] = await models.CustomerAddress.create([{
          ...values, ownerId, version: 0, createdChannel: 'COUNTER',
          profileHidden: true, createdBy: staffId
        }], { session });
        return { id: String(doc._id), label: doc.label, areaCode: doc.areaCode, pointConfirmedAt: doc.pointConfirmedAt };
      });
    },
    async update(ownerId, kind, resourceId, body, key) {
      id(resourceId);
      const isPet = kind === 'pet', Model = isPet ? models.Pet : models.CustomerAddress;
      exact(body, [...(isPet ? petKeys : addressKeys), 'expectedVersion'], ['expectedVersion']);
      number(body.expectedVersion, 0, Number.MAX_SAFE_INTEGER, true);
      return command(ownerId, `UPDATE_${kind}:${resourceId}`, key, body, async session => {
        const existing = await Model.findById(resourceId, isPet ? { ownerId: 1, ageMonths: 1 } : { ownerId: 1 }).session(session).lean();
        if (existing && String(existing.ownerId) !== String(ownerId)) {
          fail('FORBIDDEN', 'You do not have permission to open this page.', 403);
        }
        const values = isPet ? await petValues(body, existing?.ageMonths === 0) : await addressValues(body, true);
        const update = { $set: values, $inc: { version: 1 } };
        if (isPet && body.ageMonths === undefined) update.$unset = { ageMonths: 1 };
        const doc = await Model.findOneAndUpdate({ _id: resourceId, ownerId, state: 'ACTIVE',
          ...(isPet ? {} : { profileHidden: { $ne: true } }), version: body.expectedVersion },
          update, { returnDocument: 'after', session, runValidators: true });
        if (!doc) fail('VERSION_CONFLICT', 'Owned active record unavailable or changed', 409);
        return { id: String(doc._id), version: doc.version };
      });
    },
    async archive(ownerId, kind, resourceId, body, key) {
      id(resourceId); exact(body, ['expectedVersion'], ['expectedVersion']);
      number(body.expectedVersion, 0, Number.MAX_SAFE_INTEGER, true);
      const Model = kind === 'pet' ? models.Pet : models.CustomerAddress;
      return command(ownerId, `ARCHIVE_${kind}:${resourceId}`, key, body, async session => {
        const doc = await Model.findOneAndUpdate({ _id: resourceId, ownerId, state: 'ACTIVE',
          ...(kind === 'pet' ? {} : { profileHidden: { $ne: true } }), version: body.expectedVersion },
          { $set: { state: 'ARCHIVED' }, $inc: { version: 1 } }, { returnDocument: 'after', session });
        if (!doc) fail('VERSION_CONFLICT', 'Owned active record unavailable or changed', 409);
        // The archive write and checkout's bookingGuard share this document,
        // serializing archive versus booking before the dependency check.
        const activeMap = await findActiveBookingsByResource(kind, ownerId, [String(doc._id)], { session, singleCheck: true });
        if ((activeMap.get(String(doc._id))?.size ?? 0) > 0) {
          fail('ACTIVE_BOOKING_CONFLICT', 'Record is used by an unfinished booking', 409);
        }
        return { id: String(doc._id), version: doc.version };
      });
    }
  };
}
