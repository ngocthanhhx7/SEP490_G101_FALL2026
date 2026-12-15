import { Types } from 'mongoose';
import { projectVisitCareReport } from '../care/visit-care-report.service.js';
import { DEMO_WORK_AREAS } from '../../constants/demo-work-areas.js';
import { hasRole } from '../../utils/roles.js';
import { fail, id } from '../../validators/pet-care.validator.js';
import { assertFinanceSourceStorage } from '../settlements/source-provisioning.js';
import { pickupHandoverActions } from '../pickup/visit-pickup.service.js';

const CARE_FIELDS = ['feeding', 'handling', 'careRequirements', 'health', 'allergies', 'medication'];
const areas = new Map(DEMO_WORK_AREAS.map(({ code, label }) => [code, label]));
const oid = value => new Types.ObjectId(value);
const validOid = value => typeof value === 'string' && /^[a-f\d]{24}$/i.test(value);
const money = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
const personName = (names, id) => names.get(String(id)) ?? null;
const validTimestamp = value => {
  if (!value) return null;
  const ms = value instanceof Date ? value.getTime() : Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
};

function savedTerms(visit, names, areaNames) {
  const snapshot = visit.snapshots ?? {};
  const base = money(snapshot.baseVnd), surcharge = money(snapshot.surchargeVnd);
  return {
    serviceName: snapshot.serviceName ?? null,
    durationMinutes: snapshot.careMinutes ?? null,
    serviceAddress: snapshot.serviceAddress ?? null,
    areaName: areaNames.get(visit.areaCode) ?? areas.get(visit.areaCode) ?? visit.areaCode ?? null,
    startAt: visit.startAt ?? null,
    endAt: visit.endAt ?? null,
    petNames: (snapshot.pets ?? []).map(pet => pet.name).filter(Boolean),
    petSummaries: (snapshot.pets ?? []).filter(pet => typeof pet.name === 'string' && pet.name).map(pet => ({
      name: pet.name, species: pet.species === 'DOG' || pet.species === 'CAT' ? pet.species : null,
      weightKg: typeof pet.weightKg === 'number' && Number.isFinite(pet.weightKg) && pet.weightKg > 0 ? pet.weightKg : null
    })),
    location: visit.location ?? null,
    baseVnd: base,
    surchargeVnd: surcharge,
    visitPriceVnd: base === null || surcharge === null ? null : money(base + surcharge),
    requestedSitterName: personName(names, visit.requestedSitterId),
    careRequirements: [
      ...(snapshot.care?.customerInstructions ? [snapshot.care.customerInstructions] : []),
      ...(snapshot.care?.pets ?? []).flatMap(pet => CARE_FIELDS.flatMap(key => {
        const entry = pet.careProfile?.[key];
        return entry?.status === 'KNOWN' && typeof entry.value === 'string'
          ? [`${pet.name}: ${entry.value}`] : [];
      })),
      ...(visit.careInstructions?.tasks ?? []).filter(task => !task.locked && task.label).map(task => `Dặn dò: ${task.label}`)
    ]
  };
}

function savedPrice(booking, visits) {
  const quote = booking.checkoutSnapshot?.quote;
  const base = money(quote?.baseVnd), surcharge = money(quote?.surchargeVnd);
  const prices = visits.map(({ snapshots }) => {
    const base = money(snapshots?.baseVnd), surcharge = money(snapshots?.surchargeVnd);
    return base === null || surcharge === null ? null : money(base + surcharge);
  });
  return {
    visitCount: money(quote?.visitCount) ?? money(booking.originalVisitCount) ?? (visits.length || null),
    visitPricesVnd: prices.includes(null) ? [] : [...new Set(prices)].sort((a, b) => a - b),
    baseVnd: base, surchargeVnd: surcharge,
    grossVnd: base === null || surcharge === null ? null : money(base + surcharge),
    comboBps: money(quote?.comboBps),
    discountVnd: money(quote?.discountVnd),
    tierDiscountVnd: money(quote?.tierDiscountVnd),
    tierCode: quote?.tier?.code ?? null,
    tierDiscountBps: money(quote?.tier?.discountBps),
    pickupFeeVnd: money(quote?.pickupFeeVnd),
    subtotalVnd: money(quote?.subtotalVnd),
    orderFeeVnd: money(quote?.orderFeeVnd),
    totalVnd: money(quote?.totalVnd) ?? money(booking.paymentSnapshot?.amountVnd)
  };
}

function savedPolicies(booking) {
  const snapshot = booking.checkoutSnapshot;
  const items = snapshot?.quote?.items;
  if (!snapshot?.consentAt || !Array.isArray(items)) return [];
  return items.slice(0, 60).flatMap((item, index) => {
    const { servicePolicy, servicePolicyVersion, visitCount } = item ?? {};
    if (!Number.isSafeInteger(servicePolicyVersion) || servicePolicyVersion < 1
      || typeof servicePolicy?.title !== 'string' || typeof servicePolicy.body !== 'string') return [];
    return [{ item: index + 1, version: servicePolicyVersion, title: servicePolicy.title, body: servicePolicy.body,
      visitCount: Number.isSafeInteger(visitCount) && visitCount > 0 ? visitCount : null }];
  });
}

export function createBookingDetailsService({ connection, clock = Date.now }) {
  async function project(booking, { includeCustomerName = false } = {}) {
    const asOf = clock();
    const original = booking.checkoutSnapshot?.customerVisits ?? [];
    const codes = [...new Set(original.map(visit => visit.areaCode).filter(code => typeof code === 'string'))];
    const areaRows = codes.length ? await connection.db.collection('serviceareas').find({ _id: { $in: codes } },
      { projection: { label: 1 }, maxTimeMS: 2000 }).limit(60).toArray() : [];
    const areaNames = new Map(areaRows.map(area => [area._id, area.label]));
    const visits = await connection.db.collection('visits').find({
      bookingId: booking._id, state: { $ne: 'SUPERSEDED' },
      ...(booking.visitIds?.length ? { _id: { $in: booking.visitIds } } : {})
    }, { projection: { startAt: 1, endAt: 1, state: 1, sitterId: 1, assignedAt: 1, acceptedAt: 1, customerVisitId: 1, bookingChangeRequestId: 1, customerScheduleConsent: 1, previousStartAt: 1, previousEndAt: 1, checkInAt: 1, checkOutAt: 1, cancelledAt: 1, cancellationFeeVnd: 1, cancellationReason: 1, checklist: 1, currentInstructionVersion: 1, acknowledgedInstructionVersion: 1, 'careInstructions.tasks': 1, 'snapshots.serviceName': 1, 'snapshots.checklistItems': 1, 'snapshots.workflow': 1, 'snapshots.pets': 1, 'snapshots.pickup': 1, pickedUpAt: 1, returnedAt: 1, workflowResults: 1, location: 1, evidenceRefs: 1, customerNote: 1 }, maxTimeMS: 2000 })
      .sort({ startAt: 1, _id: 1 }).limit(60).toArray();
    const refundRows = await connection.db.collection('refunds').find({
      bookingId: booking._id,
      state: { $in: ['RECORDED', 'APPROVED', 'TRANSFER_PENDING', 'PAID'] }
    }, { projection: { visitId: 1, sourceType: 1, state: 1, amountVnd: 1, lateFeeVnd: 1, comboDiscountAdjustmentVnd: 1, reason: 1, recordedAt: 1 }, maxTimeMS: 2000 })
      .sort({ recordedAt: -1, _id: -1 }).limit(60).toArray();
    const paymentRows = await connection.db.collection('payments').find({
      $or: [{ bookingId: booking._id }, { 'bookingAllocations.bookingId': booking._id }],
      state: { $in: ['VERIFIED', 'COUNTER_VERIFIED', 'RECONCILIATION_REQUIRED'] }
    }, {
      projection: {
        _id: 1, provider: 1, state: 1, receiptMoney: 1, bookingAllocations: 1,
        counterTotalVnd: 1, counterReceiptId: 1, providerTransactionReference: 1, receivedAt: 1, verifiedAt: 1
      },
      maxTimeMS: 2000
    }).sort({ verifiedAt: -1, receivedAt: -1, _id: -1 }).limit(20).toArray();
    const changeIds = [...new Set(visits.map(visit => visit.bookingChangeRequestId).filter(Boolean).map(String))]
      .filter(validOid).map(oid);
    const unassignedVisitIds = visits.filter(visit => ['SCHEDULED', 'OFFERED'].includes(visit.state) && !visit.sitterId).map(visit => visit._id);
    const [approvedChanges, pendingOfferRows] = await Promise.all([
      connection.db.collection('bookingchangerequests').find(
        changeIds.length
          ? { $or: [{ _id: { $in: changeIds }, state: 'APPROVED' }, { bookingId: booking._id, state: 'APPROVED' }] }
          : { bookingId: booking._id, state: 'APPROVED' },
        { projection: { items: 1, resolvedAt: 1 }, maxTimeMS: 2000 }
      ).sort({ resolvedAt: -1, _id: -1 }).limit(60).toArray(),
      unassignedVisitIds.length ? connection.db.collection('employeevisitoffers').find(
        { visitId: { $in: unassignedVisitIds }, state: 'PENDING', deadline: { $gt: new Date(asOf) } },
        { projection: { visitId: 1, sitterId: 1, offeredAt: 1 }, maxTimeMS: 2000 }
      ).sort({ offeredAt: -1, _id: 1 }).limit(300).toArray() : Promise.resolve([])
    ]);
    const ids = [...new Set([
      ...(includeCustomerName ? [booking.customerId] : []),
      ...original.map(visit => visit.requestedSitterId),
      ...visits.map(visit => visit.sitterId),
      ...pendingOfferRows.map(offer => offer.sitterId)
    ].filter(Boolean).map(String))].filter(validOid);
    const users = ids.length ? await connection.db.collection('users').find({ _id: { $in: ids.map(oid) } },
      { projection: { displayName: 1 }, maxTimeMS: 2000 }).toArray() : [];
    const names = new Map(users.map(user => [String(user._id), user.displayName]));
    const originalLocations = new Map(original.map(visit => [String(visit._id), visit.location ?? null]));
    const originalSlots = new Map(original.map(visit => [String(visit._id), { startAt: visit.startAt ?? null, endAt: visit.endAt ?? null }]));
    const actualCountsByOriginal = new Map();
    for (const row of visits) {
      const key = String(row.customerVisitId ?? row._id);
      actualCountsByOriginal.set(key, (actualCountsByOriginal.get(key) ?? 0) + 1);
    }
    const changesById = new Map(approvedChanges.map(change => [String(change._id), change]));
    const latestApprovedItemByVisitId = new Map();
    for (const change of approvedChanges) {
      for (const entry of change.items ?? []) {
        const key = String(entry?.visitId ?? '');
        if (key && !latestApprovedItemByVisitId.has(key)) latestApprovedItemByVisitId.set(key, entry);
      }
    }
    const pendingOfferVisitIds = new Set();
    const invitedSitterNamesByVisitId = new Map();
    for (const offer of pendingOfferRows) {
      const visitKey = String(offer.visitId);
      pendingOfferVisitIds.add(visitKey);
      const displayName = personName(names, offer.sitterId);
      if (!displayName) continue;
      const list = invitedSitterNamesByVisitId.get(visitKey) ?? [];
      if (!list.includes(displayName)) {
        list.push(displayName);
        invitedSitterNamesByVisitId.set(visitKey, list);
      }
    }
    const bookingCode = booking.bookingCode ?? booking.code ?? null;
    const buildPreviousSlot = (visit, oldStartAt, oldEndAt) => {
      const oldStartMs = validTimestamp(oldStartAt);
      const currentStartMs = validTimestamp(visit.startAt);
      if (oldStartMs === null || currentStartMs === null) return {};
      const oldEndMs = validTimestamp(oldEndAt);
      const currentEndMs = validTimestamp(visit.endAt);
      const startChanged = oldStartMs !== currentStartMs;
      const endChanged = oldEndMs !== null && currentEndMs !== null && oldEndMs !== currentEndMs;
      if (!startChanged && !endChanged) return {};
      return {
        previousStartAt: oldStartAt,
        ...(oldEndMs !== null ? { previousEndAt: oldEndAt } : {})
      };
    };
    const previousSlotFor = visit => {
      if (visit.bookingChangeRequestId) {
        const change = changesById.get(String(visit.bookingChangeRequestId));
        const item = change?.items?.find(entry => String(entry.visitId) === String(visit._id));
        const fromLinkedChange = buildPreviousSlot(visit, item?.oldStartAt, item?.oldEndAt);
        if (fromLinkedChange.previousStartAt) return fromLinkedChange;
      } else {
        const item = latestApprovedItemByVisitId.get(String(visit._id));
        const fromBookingChange = buildPreviousSlot(visit, item?.oldStartAt, item?.oldEndAt);
        if (fromBookingChange.previousStartAt) return fromBookingChange;
      }
      const fromVisitPrevious = buildPreviousSlot(visit, visit.previousStartAt, visit.previousEndAt);
      if (fromVisitPrevious.previousStartAt) return fromVisitPrevious;
      if (visit.customerScheduleConsent) {
        const originalKey = String(visit.customerVisitId ?? visit._id);
        if (actualCountsByOriginal.get(originalKey) === 1) {
          const orig = originalSlots.get(originalKey);
          const fromOriginal = buildPreviousSlot(visit, orig?.startAt, orig?.endAt);
          if (fromOriginal.previousStartAt) return fromOriginal;
        }
      }
      return {};
    };
    const payments = paymentRows.map(row => {
      const allocation = Array.isArray(row.bookingAllocations)
        ? row.bookingAllocations.find(entry => String(entry.bookingId) === String(booking._id))
        : null;
      const amountVnd = money(allocation?.amountVnd) ?? money(row.receiptMoney?.amountVnd) ?? 0;
      return {
        id: String(row._id),
        provider: row.provider ?? null,
        state: row.state ?? null,
        amountVnd,
        ...(Number.isSafeInteger(row.counterTotalVnd) && row.counterTotalVnd !== amountVnd
          ? { basketTotalVnd: row.counterTotalVnd } : {}),
        ...(row.counterReceiptId ? { counterReceiptId: row.counterReceiptId } : {}),
        ...(row.providerTransactionReference ? { transactionReference: row.providerTransactionReference } : {}),
        paidAt: row.verifiedAt ?? row.receivedAt ?? null
      };
    });
    const invoiceStatus = (booking.paymentState === 'PAID' || booking.state === 'COMPLETED')
      ? 'PENDING_PROVIDER_CONFIG'
      : 'NOT_DUE';
    return {
      ...(bookingCode ? { bookingCode } : {}),
      ...(includeCustomerName ? { customerName: personName(names, booking.customerId) } : {}),
      createdChannel: booking.createdChannel ?? 'ONLINE',
      executionWorkflow: 'VISIT_BASED',
      bookingLocations: [...new Set(original.map(visit => visit.location).filter(Boolean))],
      invoiceStatus,
      details: {
        consentAt: booking.checkoutSnapshot?.consentAt ?? null,
        servicePolicies: savedPolicies(booking),
        terms: original.map(visit => {
          const saved = savedTerms(visit, names, areaNames);
          const actual = visits.filter(row => row.customerVisitId === String(visit._id));
          return actual.length === 1 ? { ...saved, startAt: actual[0].startAt, endAt: actual[0].endAt } : saved;
        }).sort((a, b) => new Date(a.startAt) - new Date(b.startAt)),
        visits: visits.map(visit => ({
          ...projectVisitCareReport(visit, {
            asOf,
            sitterName: personName(names, visit.sitterId),
            customerView: !includeCustomerName,
            includeCustomerNote: true
          }),
          location: visit.location ?? originalLocations.get(String(visit.customerVisitId ?? visit._id)) ?? null,
          ...(visit.assignedAt ? { assignedAt: visit.assignedAt } : {}),
          ...(visit.acceptedAt ? { acceptedAt: visit.acceptedAt } : {}),
          ...previousSlotFor(visit),
          ...(pendingOfferVisitIds.has(String(visit._id)) ? {
            hasPendingOffer: true,
            ...(invitedSitterNamesByVisitId.get(String(visit._id))?.length
              ? { invitedSitterNames: invitedSitterNamesByVisitId.get(String(visit._id)) }
              : {})
          } : {}),
          ...(visit.location === 'FACILITY' && visit.snapshots?.pickup ? { pickup: {
            addressText: visit.snapshots.pickup.addressText, distanceMeters: visit.snapshots.pickup.distanceMeters,
            feeVnd: visit.snapshots.pickup.feeVnd, pickedUpAt: visit.pickedUpAt ?? null, returnedAt: visit.returnedAt ?? null,
            ...(includeCustomerName ? pickupHandoverActions(visit, clock()) : {})
          } } : {}),
          ...(visit.cancelledAt ? { cancelledAt: visit.cancelledAt } : {}),
          ...(Number.isSafeInteger(visit.cancellationFeeVnd) ? { cancellationFeeVnd: visit.cancellationFeeVnd } : {}),
          ...(visit.cancellationReason ? { cancellationReason: visit.cancellationReason } : {})
        })),
        price: savedPrice(booking, original),
        payments,
        refunds: refundRows.map(row => ({
          id: String(row._id),
          visitId: row.visitId ? String(row.visitId) : null,
          sourceType: row.sourceType ?? 'COMPLAINT',
          state: row.state ?? 'RECORDED',
          amountVnd: money(row.amountVnd) ?? 0,
          lateFeeVnd: money(row.lateFeeVnd) ?? 0,
          comboDiscountAdjustmentVnd: money(row.comboDiscountAdjustmentVnd) ?? 0,
          reason: row.reason ?? null,
          recordedAt: row.recordedAt ?? null
        }))
      }
    };
  }

  return {
    project,
    async readStaff(actor, bookingId) {
      if (actor?.state !== 'ACTIVE' || actor.synthetic === true)
        fail('UNAUTHENTICATED', 'Authentication required', 401);
      if (!hasRole(actor.roles, 'STAFF')) fail('FORBIDDEN', 'Staff or Admin required', 403);
      id(bookingId);
      await assertFinanceSourceStorage(connection);
      const booking = await connection.db.collection('bookings').findOne({ _id: oid(bookingId) },
        { maxTimeMS: 2000 });
      if (!booking) fail('RESOURCE_NOT_FOUND', 'Booking unavailable', 404);
      return {
        id: String(booking._id),
        state: booking.state,
        paymentMode: booking.paymentMode,
        paymentState: booking.paymentState,
        ...(booking.createdChannel === 'COUNTER' && booking.paymentState === 'PAID' && booking.counterCheckoutId
          ? { counterCheckoutId: booking.counterCheckoutId } : {}),
        ...(booking.paymentMode === 'PREPAY' ? { paymentDeadlineAt: booking.paymentDeadlineAt } : {}),
        ...await project(booking, { includeCustomerName: true })
      };
    }
  };
}
