import { Types } from 'mongoose';
import { hasRole } from '../../utils/roles.js';
import { digest, fail } from '../../validators/pet-care.validator.js';
import {
  parseBillingDocumentParams,
  parseBillingListQuery,
  parsePrintAuditBody
} from '../../validators/billing-documents.validator.js';
import { calculateGroomingPayable } from '../grooming/grooming-payable.service.js';

const oid = value => new Types.ObjectId(String(value));
const money = value => Number.isSafeInteger(value) && value >= 0 ? value : 0;
const isoOrNull = value => {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
};

const INVOICE_UNCONFIGURED_MESSAGE = 'Chưa cấu hình hồ sơ thuế pháp nhân và nhà cung cấp hóa đơn điện tử hợp lệ. Chứng từ hiển thị là phiếu xác nhận thanh toán, không thay thế hóa đơn thuế theo Nghị định 254/2026/NĐ-CP.';
const LEGAL_DISCLAIMER = 'PHIẾU XÁC NHẬN THANH TOÁN — KHÔNG PHẢI HÓA ĐƠN ĐIỆN TỬ / HÓA ĐƠN THUẾ';

function requireActiveActor(actor) {
  if (!actor || actor.state !== 'ACTIVE' || actor.synthetic === true || typeof actor.userId !== 'string') {
    fail('UNAUTHENTICATED', 'Authentication required', 401);
  }
}

function canReadBillingHub(actor) {
  return ['ADMIN', 'STAFF', 'SALE_STAFF'].some(role => hasRole(actor.roles, role));
}

function buildInvoiceInfo(status) {
  return {
    status,
    providerConfigured: false,
    taxProfileConfigured: false,
    message: status === 'PENDING_PROVIDER_CONFIG'
      ? INVOICE_UNCONFIGURED_MESSAGE
      : 'Giao dịch chưa đến thời điểm lập hóa đơn hoặc đã hủy không phát sinh doanh thu.'
  };
}

const escapeRegex = text => text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
const DEFAULT_BATCH_SIZE = 200;
const DEFAULT_MAX_SCAN_BATCHES = 25;
const DEFAULT_SCAN_BUDGET_MS = 4000;

function bookingReceiptCode(booking) {
  return booking.bookingCode ?? booking.code ?? `BK-${String(booking._id).slice(-8).toUpperCase()}`;
}

function compareBillingRows(a, b) {
  const bMs = b.occurredAt ? Date.parse(b.occurredAt) : 0;
  const aMs = a.occurredAt ? Date.parse(a.occurredAt) : 0;
  if (bMs !== aMs) return bMs - aMs;
  if (b.sourceId === a.sourceId) return 0;
  return b.sourceId > a.sourceId ? 1 : -1;
}

function pushTopBillingRow(topItems, row, keepTop) {
  topItems.push(row);
  const trimThreshold = Math.max(keepTop * 2, 200);
  if (topItems.length >= trimThreshold) {
    topItems.sort(compareBillingRows);
    topItems.length = keepTop;
  }
}

export function createBillingDocumentsService({ connection, clock = Date.now, scanOptions = {} }) {
  const col = name => connection.db.collection(name);
  const now = () => new Date(clock());
  const batchSize = Number.isSafeInteger(scanOptions?.batchSize) && scanOptions.batchSize > 0
    ? Math.min(500, scanOptions.batchSize)
    : DEFAULT_BATCH_SIZE;
  const maxScanBatches = Number.isSafeInteger(scanOptions?.maxScanBatches) && scanOptions.maxScanBatches > 0
    ? scanOptions.maxScanBatches
    : DEFAULT_MAX_SCAN_BATCHES;
  const scanTimeBudgetMs = Number.isSafeInteger(scanOptions?.scanTimeBudgetMs) && scanOptions.scanTimeBudgetMs > 0
    ? scanOptions.scanTimeBudgetMs
    : DEFAULT_SCAN_BUDGET_MS;

  function createCollectionChecker() {
    const cache = new Map();
    return async name => {
      if (cache.has(name)) return cache.get(name);
      const exists = (await connection.db.listCollections({ name }, { nameOnly: true }).toArray()).length > 0;
      cache.set(name, exists);
      return exists;
    };
  }

  async function safeFind(name, filter, options = {}, hasCollection = null) {
    if (hasCollection) {
      if (!(await hasCollection(name))) return [];
    } else {
      const exists = await connection.db.listCollections({ name }, { nameOnly: true }).toArray();
      if (!exists.length) return [];
    }
    return col(name).find(filter, { maxTimeMS: 3000, ...options }).toArray();
  }

  async function batchUsers(userIds, hasCollection = null) {
    const valid = [...new Set(userIds.filter(Boolean).map(String))].filter(v => Types.ObjectId.isValid(v));
    if (!valid.length) return new Map();
    const rows = await safeFind('users', { _id: { $in: valid.map(oid) } }, { projection: { displayName: 1 } }, hasCollection);
    return new Map(rows.map(row => [String(row._id), row.displayName ?? null]));
  }

  function bookingPaymentStatus(booking, collectedVnd, hasReconciliation) {
    if (hasReconciliation) return 'RECONCILIATION_REQUIRED';
    if (booking.paymentState === 'PAID') return 'PAID';
    if (booking.state === 'AWAITING_PAYMENT') return 'AWAITING_PAYMENT';
    if (['CANCELLED', 'PAYMENT_EXPIRED'].includes(booking.state) && collectedVnd === 0) return 'NO_CHARGE';
    return collectedVnd > 0 ? 'PARTIAL' : 'UNPAID';
  }

  function computeGroomingBillingSummary(doc, payable, hasRecon) {
    const agreedSurchargeSum = (doc.pets ?? [])
      .filter(pet => pet.surchargeConsent === true && money(pet.surchargeVnd) > 0)
      .reduce((sum, pet) => sum + money(pet.surchargeVnd), 0);
    const hasReadyPayable = payable.valid && payable.readyPetCount > 0;
    const totalServiceValueVnd = hasReadyPayable && payable.grossTotalVnd > 0
      ? payable.grossTotalVnd
      : money(doc.pricing?.totalVnd) + agreedSurchargeSum;
    const prepaidCollected = doc.createdChannel === 'COUNTER' && doc.prepaid && doc.counterPaymentState !== 'AWAITING_PAYMENT'
      ? money(doc.prepaid.amountVnd)
      : 0;
    const shopPaidFromArray = Array.isArray(doc.shopPayments) && doc.shopPayments.length > 0
      ? doc.shopPayments.reduce((sum, entry) => sum + money(entry.amountVnd), 0)
      : null;
    const totalCollectedVnd = hasReadyPayable
      ? (payable.prepaidAppliedVnd + payable.paidVnd)
      : (prepaidCollected > 0
        ? prepaidCollected + (shopPaidFromArray ?? 0)
        : (shopPaidFromArray ?? money(doc.payment?.amountVnd)));
    const isClosedNoCharge = ['CANCELLED', 'NO_SHOW', 'CLOSED_NO_CHARGE'].includes(doc.status);
    const remainingDueVnd = hasReadyPayable
      ? payable.remainingDueVnd
      : (isClosedNoCharge ? 0 : Math.max(0, totalServiceValueVnd - totalCollectedVnd));

    let paymentStatus = 'UNPAID';
    if (hasRecon) {
      paymentStatus = 'RECONCILIATION_REQUIRED';
    } else if (doc.createdChannel === 'COUNTER' && doc.counterPaymentState === 'AWAITING_PAYMENT') {
      paymentStatus = 'AWAITING_PAYMENT';
    } else if (isClosedNoCharge && totalCollectedVnd === 0) {
      paymentStatus = 'NO_CHARGE';
    } else if (remainingDueVnd === 0 && totalCollectedVnd > 0) {
      paymentStatus = 'PAID';
    } else if (totalCollectedVnd > 0) {
      paymentStatus = 'PARTIAL';
    }

    return {
      totalServiceValueVnd,
      totalCollectedVnd,
      remainingDueVnd,
      tipVnd: payable.valid ? payable.tipVnd : 0,
      paymentStatus
    };
  }

  function productPaymentStatus(order, hasReconciliation) {
    if (hasReconciliation) return 'RECONCILIATION_REQUIRED';
    if (order.paid) return 'PAID';
    if (order.status === 'CANCELLED') return 'NO_CHARGE';
    if (order.status === 'AWAITING_PAYMENT') return 'AWAITING_PAYMENT';
    return 'UNPAID';
  }

  async function list(actor, query = {}) {
    requireActiveActor(actor);
    if (!canReadBillingHub(actor)) fail('FORBIDDEN', 'Billing access denied', 403);
    const parsed = parseBillingListQuery(query);
    const hasCollection = createCollectionChecker();

    const isAdmin = hasRole(actor.roles, 'ADMIN');
    const isStaff = hasRole(actor.roles, 'STAFF');
    const isSaleStaff = hasRole(actor.roles, 'SALE_STAFF');
    const onlyCounterScope = !isAdmin && !isStaff && isSaleStaff;
    const allowProductOrders = isAdmin || isSaleStaff;
    const allowServices = isAdmin || isStaff || isSaleStaff;

    const fromDate = parsed.from ? new Date(`${parsed.from}T00:00:00+07:00`) : null;
    const toDate = parsed.to ? new Date(new Date(`${parsed.to}T00:00:00+07:00`).getTime() + 86400000) : null;
    const dateRange = fromDate || toDate
      ? { ...(fromDate ? { $gte: fromDate } : {}), ...(toDate ? { $lt: toDate } : {}) }
      : null;

    const channelClause = onlyCounterScope || parsed.channel === 'COUNTER'
      ? { createdChannel: 'COUNTER' }
      : parsed.channel === 'ONLINE'
        ? { createdChannel: { $ne: 'COUNTER' } }
        : null;
    const productChannelClause = onlyCounterScope || parsed.channel === 'COUNTER'
      ? { channel: 'COUNTER' }
      : parsed.channel === 'ONLINE'
        ? { channel: { $ne: 'COUNTER' } }
        : null;

    const searchTrim = parsed.search;
    const searchLower = searchTrim.toLowerCase();
    const matchesAllReceiptPrefixes = Boolean(searchLower) && 'pt-'.includes(searchLower);
    const codeSearch = searchTrim.replace(/^(?:pt-|t-)/iu, '');
    const textRe = searchTrim ? new RegExp(escapeRegex(searchTrim), 'iu') : null;
    const codeRe = codeSearch ? new RegExp(escapeRegex(codeSearch), 'iu') : null;

    let truncated = false;
    const truncatedSources = [];

    // Pre-resolve reconciliation targets & search-matched user IDs once per query when needed.
    const [reconRows, matchedUsers] = await Promise.all([
      parsed.paymentState === 'RECONCILIATION_REQUIRED' && allowServices && ['ALL', 'BOOKING', 'GROOMING'].includes(parsed.sourceType)
        ? safeFind(
          'payments',
          { state: 'RECONCILIATION_REQUIRED' },
          { projection: { bookingId: 1, bookingAllocations: 1, groomingAppointmentId: 1 }, limit: 2000 },
          hasCollection
        )
        : Promise.resolve(null),
      textRe
        ? safeFind('users', { displayName: textRe }, { projection: { _id: 1 }, limit: 1000 }, hasCollection)
        : Promise.resolve([])
    ]);
    if (Array.isArray(reconRows) && reconRows.length >= 2000) truncated = true;
    const matchedUserIds = matchedUsers.map(u => u._id);

    let reconBookingIds = null;
    let reconGroomingIds = null;
    if (Array.isArray(reconRows)) {
      const bSet = new Map();
      const gSet = new Map();
      for (const p of reconRows) {
        if (p.bookingId) bSet.set(String(p.bookingId), p.bookingId);
        if (Array.isArray(p.bookingAllocations)) {
          for (const alloc of p.bookingAllocations) {
            if (alloc?.bookingId) bSet.set(String(alloc.bookingId), alloc.bookingId);
          }
        }
        if (p.groomingAppointmentId) gSet.set(String(p.groomingAppointmentId), p.groomingAppointmentId);
      }
      reconBookingIds = [...bSet.values()];
      reconGroomingIds = [...gSet.values()];
    }

    const summary = {
      totalCollectedVnd: 0,
      totalRefundedVnd: 0,
      netCollectedVnd: 0,
      reconciliationCount: 0,
      pendingInvoiceCount: 0,
      matchedCount: 0,
      eInvoiceProviderConfigured: false,
      taxProfileConfigured: false
    };
    const topItems = [];
    const offset = (parsed.page - 1) * parsed.limit;
    const keepTop = parsed.page * parsed.limit;
    const deadlineMs = Date.now() + scanTimeBudgetMs;

    function recordRow(row) {
      if (parsed.paymentState !== 'ALL' && row.paymentStatus !== parsed.paymentState) return;
      if (parsed.invoiceState !== 'ALL' && row.invoiceStatus !== parsed.invoiceState) return;
      if (searchLower) {
        const hay = [row.referenceCode, row.receiptNumber, row.customerName, row.title].filter(Boolean).join(' ').toLowerCase();
        if (!hay.includes(searchLower)) return;
      }
      summary.matchedCount += 1;
      summary.totalCollectedVnd += row.collectedVnd;
      summary.totalRefundedVnd += row.refundedVnd;
      summary.netCollectedVnd += row.collectedVnd - row.refundedVnd;
      if (row.reconciliationCount > 0) summary.reconciliationCount += 1;
      if (row.invoiceStatus === 'PENDING_PROVIDER_CONFIG') summary.pendingInvoiceCount += 1;
      pushTopBillingRow(topItems, row, keepTop);
    }

    async function scanInBatches(collectionName, sourceLabel, clauses, findOptions, onBatch) {
      if (!(await hasCollection(collectionName))) return;
      let cursorId = null;
      let batches = 0;
      while (true) {
        if (batches >= maxScanBatches || Date.now() >= deadlineMs) {
          truncated = true;
          truncatedSources.push(sourceLabel);
          break;
        }
        batches += 1;
        const stepClauses = cursorId ? [...clauses, { _id: { $lt: cursorId } }] : clauses;
        const filter = stepClauses.length === 0 ? {} : (stepClauses.length === 1 ? stepClauses[0] : { $and: stepClauses });
        const batch = await col(collectionName)
          .find(filter, { ...findOptions, sort: { _id: -1 }, limit: batchSize, maxTimeMS: 3000 })
          .toArray();
        if (!batch.length) break;
        await onBatch(batch);
        if (batch.length < batchSize) break;
        cursorId = batch[batch.length - 1]._id;
      }
    }

    const scanTasks = [];

    if (allowServices && (parsed.sourceType === 'ALL' || parsed.sourceType === 'BOOKING')
      && !(reconBookingIds && reconBookingIds.length === 0)) {
      const clauses = [{ counterProfileHidden: { $ne: true } }];
      if (channelClause) clauses.push(channelClause);
      if (dateRange) clauses.push({ createdAt: dateRange });
      if (reconBookingIds) {
        clauses.push({ _id: { $in: reconBookingIds } });
      } else if (parsed.paymentState === 'PAID') {
        clauses.push({ paymentState: 'PAID' });
      } else if (parsed.paymentState === 'AWAITING_PAYMENT') {
        clauses.push({ paymentState: { $ne: 'PAID' }, state: 'AWAITING_PAYMENT' });
      } else if (parsed.paymentState === 'NO_CHARGE') {
        clauses.push({ paymentState: { $ne: 'PAID' }, state: { $in: ['CANCELLED', 'PAYMENT_EXPIRED'] } });
      } else if (parsed.paymentState === 'PARTIAL') {
        clauses.push({ paymentState: { $ne: 'PAID' }, state: { $nin: ['AWAITING_PAYMENT'] } });
      } else if (parsed.paymentState === 'UNPAID') {
        clauses.push({ paymentState: { $ne: 'PAID' }, state: { $nin: ['AWAITING_PAYMENT', 'CANCELLED', 'PAYMENT_EXPIRED'] } });
      }
      if (parsed.invoiceState === 'PENDING_PROVIDER_CONFIG') {
        clauses.push({ $or: [{ paymentState: 'PAID' }, { state: 'COMPLETED' }] });
      } else if (parsed.invoiceState === 'NOT_DUE') {
        clauses.push({ paymentState: { $ne: 'PAID' }, state: { $ne: 'COMPLETED' } });
      }
      if (textRe && codeRe && !matchesAllReceiptPrefixes && matchedUsers.length < 1000 && !'dịch vụ chăm sóc thú cưng'.includes(searchLower)) {
        const searchOr = [
          { bookingCode: codeRe },
          { code: codeRe },
          { 'checkoutSnapshot.customerVisits.snapshots.serviceName': textRe }
        ];
        if (matchedUserIds.length) searchOr.push({ customerId: { $in: matchedUserIds } });
        if (Types.ObjectId.isValid(codeSearch)) searchOr.push({ _id: oid(codeSearch) });
        if ('pt-bk-'.includes(searchLower) || /^(?:pt-bk-|t-bk-|-bk-|bk-|k-|-)?[0-9a-f]{1,8}$/iu.test(searchTrim)) {
          searchOr.push({ bookingCode: null, code: null });
        }
        clauses.push({ $or: searchOr });
      }

      scanTasks.push(scanInBatches('bookings', 'BOOKING', clauses, {
        projection: {
          _id: 1, bookingCode: 1, code: 1, customerId: 1, state: 1, paymentState: 1, paymentMode: 1,
          createdChannel: 1, createdAt: 1, paidAt: 1, 'paymentSnapshot.amountVnd': 1,
          'checkoutSnapshot.customerVisits.location': 1,
          'checkoutSnapshot.customerVisits.snapshots.serviceName': 1
        }
      }, async bookings => {
        const bookingIds = bookings.map(b => b._id);
        const [bookingPayments, bookingRefunds, userNames] = await Promise.all([
          safeFind('payments', {
            $or: [{ bookingId: { $in: bookingIds } }, { 'bookingAllocations.bookingId': { $in: bookingIds } }],
            state: { $in: ['VERIFIED', 'COUNTER_VERIFIED', 'RECONCILIATION_REQUIRED'] }
          }, { projection: { bookingId: 1, bookingAllocations: 1, state: 1, receiptMoney: 1 } }, hasCollection),
          safeFind('refunds', {
            bookingId: { $in: bookingIds },
            state: { $in: ['RECORDED', 'APPROVED', 'TRANSFER_PENDING', 'PAID'] }
          }, { projection: { bookingId: 1, amountVnd: 1 } }, hasCollection),
          batchUsers(bookings.map(b => b.customerId), hasCollection)
        ]);

        const paidByBooking = new Map();
        const reconByBooking = new Map();
        for (const p of bookingPayments) {
          if (p.state === 'RECONCILIATION_REQUIRED') {
            const targets = new Set();
            if (p.bookingId) targets.add(String(p.bookingId));
            if (Array.isArray(p.bookingAllocations)) {
              for (const alloc of p.bookingAllocations) {
                if (alloc?.bookingId) targets.add(String(alloc.bookingId));
              }
            }
            for (const k of targets) reconByBooking.set(k, (reconByBooking.get(k) ?? 0) + 1);
            continue;
          }
          if (Array.isArray(p.bookingAllocations) && p.bookingAllocations.length > 0) {
            for (const alloc of p.bookingAllocations) {
              const k = String(alloc.bookingId);
              paidByBooking.set(k, (paidByBooking.get(k) ?? 0) + money(alloc.amountVnd));
            }
          } else if (p.bookingId) {
            const k = String(p.bookingId);
            paidByBooking.set(k, (paidByBooking.get(k) ?? 0) + money(p.receiptMoney?.amountVnd));
          }
        }
        const refundedByBooking = new Map();
        for (const r of bookingRefunds) {
          const k = String(r.bookingId);
          refundedByBooking.set(k, (refundedByBooking.get(k) ?? 0) + money(r.amountVnd));
        }

        for (const b of bookings) {
          const key = String(b._id);
          const code = bookingReceiptCode(b);
          const visits = b.checkoutSnapshot?.customerVisits ?? [];
          const locations = [...new Set(visits.map(v => v.location).filter(Boolean))];
          const serviceNames = [...new Set(visits.map(v => v.snapshots?.serviceName).filter(Boolean))];
          const totalValue = money(b.paymentSnapshot?.amountVnd);
          const collected = paidByBooking.get(key) ?? (b.paymentState === 'PAID' ? totalValue : 0);
          const refunded = refundedByBooking.get(key) ?? 0;
          const reconCount = reconByBooking.get(key) ?? 0;
          const paymentStatus = bookingPaymentStatus(b, collected, reconCount > 0);
          const invoiceStatus = b.paymentState === 'PAID' || b.state === 'COMPLETED' ? 'PENDING_PROVIDER_CONFIG' : 'NOT_DUE';
          recordRow({
            sourceType: 'BOOKING',
            sourceId: key,
            referenceCode: code,
            receiptNumber: `PT-${code}`,
            customerName: b.customerId ? (userNames.get(String(b.customerId)) ?? null) : null,
            title: serviceNames.join(', ') || 'Dịch vụ chăm sóc thú cưng',
            bookingChannel: b.createdChannel ?? 'ONLINE',
            serviceLocation: locations.length === 1 ? locations[0] : (locations.length > 1 ? 'MIXED' : 'HOME'),
            executionWorkflow: 'VISIT_BASED',
            totalServiceValueVnd: totalValue,
            collectedVnd: collected,
            refundedVnd: refunded,
            remainingDueVnd: paymentStatus === 'PAID' || paymentStatus === 'NO_CHARGE' ? 0 : Math.max(0, totalValue - collected),
            tipVnd: 0,
            paymentStatus,
            reconciliationCount: reconCount,
            invoiceStatus,
            occurredAt: isoOrNull(b.paidAt ?? b.createdAt)
          });
        }
      }));
    }

    if (allowServices && (parsed.sourceType === 'ALL' || parsed.sourceType === 'GROOMING')
      && !(reconGroomingIds && reconGroomingIds.length === 0)) {
      const clauses = [{ counterProfileHidden: { $ne: true } }];
      if (channelClause) clauses.push(channelClause);
      if (dateRange) clauses.push({ bookedAt: dateRange });
      if (reconGroomingIds) {
        clauses.push({ _id: { $in: reconGroomingIds } });
      } else if (parsed.paymentState === 'AWAITING_PAYMENT') {
        clauses.push({ createdChannel: 'COUNTER', counterPaymentState: 'AWAITING_PAYMENT' });
      } else if (parsed.paymentState === 'NO_CHARGE') {
        clauses.push({ status: { $in: ['CANCELLED', 'NO_SHOW', 'CLOSED_NO_CHARGE'] } });
      } else if (parsed.paymentState === 'PAID' || parsed.paymentState === 'PARTIAL') {
        const paidOr = [
          { 'prepaid.amountVnd': { $gt: 0 } },
          { 'shopPayments.0': { $exists: true } },
          { 'payment.amountVnd': { $gt: 0 } }
        ];
        if (parsed.paymentState === 'PAID') paidOr.push({ status: 'HANDED_BACK_PAID' });
        clauses.push({ $or: paidOr });
      }
      if (parsed.invoiceState === 'PENDING_PROVIDER_CONFIG') {
        clauses.push({
          $or: [
            { 'prepaid.amountVnd': { $gt: 0 } },
            { 'shopPayments.0': { $exists: true } },
            { 'payment.amountVnd': { $gt: 0 } },
            { status: { $in: ['HANDED_BACK_PAID', 'NOT_PAID'] } }
          ]
        });
      }
      if (textRe && codeRe && !matchesAllReceiptPrefixes && matchedUsers.length < 1000 && !'spa / grooming tại cửa hàng'.includes(searchLower)) {
        const searchOr = [
          { code: codeRe },
          { 'pets.services.name': textRe }
        ];
        if (matchedUserIds.length) searchOr.push({ customerId: { $in: matchedUserIds } });
        clauses.push({ $or: searchOr });
      }

      scanTasks.push(scanInBatches('groomingappointments', 'GROOMING', clauses, {}, async groomingDocs => {
        const groomingIds = groomingDocs.map(g => g._id);
        const [groomingPayments, groomingRefunds, userNames] = await Promise.all([
          safeFind('payments', {
            groomingAppointmentId: { $in: groomingIds },
            state: 'RECONCILIATION_REQUIRED'
          }, { projection: { groomingAppointmentId: 1 } }, hasCollection),
          safeFind('refunds', {
            appointmentId: { $in: groomingIds },
            state: { $in: ['RECORDED', 'APPROVED', 'TRANSFER_PENDING', 'PAID'] }
          }, { projection: { appointmentId: 1, amountVnd: 1 } }, hasCollection),
          batchUsers(groomingDocs.map(g => g.customerId), hasCollection)
        ]);
        const reconByGrooming = new Map();
        for (const p of groomingPayments) {
          if (p.groomingAppointmentId) {
            const k = String(p.groomingAppointmentId);
            reconByGrooming.set(k, (reconByGrooming.get(k) ?? 0) + 1);
          }
        }
        const refundedByGrooming = new Map();
        for (const r of groomingRefunds) {
          const k = String(r.appointmentId);
          refundedByGrooming.set(k, (refundedByGrooming.get(k) ?? 0) + money(r.amountVnd));
        }

        for (const g of groomingDocs) {
          const key = String(g._id);
          const payable = calculateGroomingPayable(g);
          const reconCount = reconByGrooming.get(key) ?? 0;
          const summaryMetrics = computeGroomingBillingSummary(g, payable, reconCount > 0);
          const refunded = refundedByGrooming.get(key) ?? 0;
          const invoiceStatus = summaryMetrics.paymentStatus === 'PAID' || summaryMetrics.paymentStatus === 'PARTIAL'
            || ['HANDED_BACK_PAID', 'NOT_PAID'].includes(g.status)
            ? 'PENDING_PROVIDER_CONFIG' : 'NOT_DUE';
          const serviceNames = [...new Set((g.pets ?? []).flatMap(p => (p.services ?? []).map(s => s.name)).filter(Boolean))];
          recordRow({
            sourceType: 'GROOMING',
            sourceId: key,
            referenceCode: g.code,
            receiptNumber: `PT-${g.code}`,
            customerName: g.customerId ? (userNames.get(String(g.customerId)) ?? null) : null,
            title: serviceNames.join(', ') || 'Spa / Grooming tại cửa hàng',
            bookingChannel: g.createdChannel ?? 'ONLINE',
            serviceLocation: 'FACILITY',
            executionWorkflow: 'GROOMING',
            totalServiceValueVnd: summaryMetrics.totalServiceValueVnd,
            collectedVnd: summaryMetrics.totalCollectedVnd,
            refundedVnd: refunded,
            remainingDueVnd: summaryMetrics.remainingDueVnd,
            tipVnd: summaryMetrics.tipVnd,
            paymentStatus: summaryMetrics.paymentStatus,
            reconciliationCount: reconCount,
            invoiceStatus,
            occurredAt: isoOrNull(g.handedBackAt ?? g.payment?.paidAt ?? g.prepaid?.paidAt ?? g.bookedAt)
          });
        }
      }));
    }

    if (allowProductOrders && (parsed.sourceType === 'ALL' || parsed.sourceType === 'PRODUCT_ORDER')
      && parsed.paymentState !== 'PARTIAL') {
      const clauses = [];
      if (productChannelClause) clauses.push(productChannelClause);
      if (dateRange) clauses.push({ createdAt: dateRange });
      if (parsed.paymentState === 'RECONCILIATION_REQUIRED') {
        clauses.push({ 'payment.receipts.state': 'RECONCILIATION_REQUIRED' });
      } else if (parsed.paymentState === 'PAID') {
        clauses.push({ paid: true });
      } else if (parsed.paymentState === 'NO_CHARGE') {
        clauses.push({ paid: { $ne: true }, status: 'CANCELLED' });
      } else if (parsed.paymentState === 'AWAITING_PAYMENT') {
        clauses.push({ paid: { $ne: true }, status: 'AWAITING_PAYMENT' });
      } else if (parsed.paymentState === 'UNPAID') {
        clauses.push({ paid: { $ne: true }, status: { $nin: ['CANCELLED', 'AWAITING_PAYMENT'] } });
      }
      if (parsed.invoiceState === 'PENDING_PROVIDER_CONFIG') {
        clauses.push({ $or: [{ paid: true }, { status: { $in: ['DELIVERED', 'PICKED_UP', 'COMPLETED'] } }] });
      } else if (parsed.invoiceState === 'NOT_DUE') {
        clauses.push({ paid: { $ne: true }, status: { $nin: ['DELIVERED', 'PICKED_UP', 'COMPLETED'] } });
      }
      if (textRe && codeRe && !matchesAllReceiptPrefixes && matchedUsers.length < 1000 && !'đơn hàng sản phẩm'.includes(searchLower) && !'khách lẻ tại quầy'.includes(searchLower)) {
        const searchOr = [
          { code: codeRe },
          { counterCustomerName: textRe }
        ];
        if (matchedUserIds.length) searchOr.push({ customerId: { $in: matchedUserIds } });
        clauses.push({ $or: searchOr });
      }

      scanTasks.push(scanInBatches('productorders', 'PRODUCT_ORDER', clauses, {
        projection: {
          _id: 1, code: 1, channel: 1, receiveMethod: 1, customerId: 1, counterCustomerName: 1, status: 1,
          paid: 1, paymentMethod: 1, total: 1, createdAt: 1, completedAt: 1,
          'payment.paidAt': 1, 'payment.receipts': 1, 'cashPayment.receivedAt': 1
        }
      }, async productOrders => {
        const userNames = await batchUsers(productOrders.map(o => o.customerId), hasCollection);
        for (const o of productOrders) {
          const key = String(o._id);
          const receipts = o.payment?.receipts ?? [];
          const reconCount = receipts.filter(r => r.state === 'RECONCILIATION_REQUIRED').length;
          const totalValue = money(o.total);
          const collected = o.paid ? totalValue : 0;
          const paymentStatus = productPaymentStatus(o, reconCount > 0);
          const invoiceStatus = o.paid || ['DELIVERED', 'PICKED_UP', 'COMPLETED'].includes(o.status)
            ? 'PENDING_PROVIDER_CONFIG' : 'NOT_DUE';
          recordRow({
            sourceType: 'PRODUCT_ORDER',
            sourceId: key,
            referenceCode: o.code,
            receiptNumber: `PT-${o.code}`,
            customerName: o.counterCustomerName || (o.customerId ? (userNames.get(String(o.customerId)) ?? null) : null) || 'Khách lẻ tại quầy',
            title: 'Đơn hàng sản phẩm',
            bookingChannel: o.channel === 'COUNTER' ? 'COUNTER' : 'ONLINE',
            serviceLocation: o.channel === 'COUNTER' || o.receiveMethod === 'PICKUP' ? 'FACILITY' : 'HOME',
            executionWorkflow: 'PRODUCT_SALE',
            totalServiceValueVnd: totalValue,
            collectedVnd: collected,
            refundedVnd: 0,
            remainingDueVnd: paymentStatus === 'PAID' || paymentStatus === 'NO_CHARGE' ? 0 : totalValue,
            tipVnd: 0,
            paymentStatus,
            reconciliationCount: reconCount,
            invoiceStatus,
            occurredAt: isoOrNull(o.cashPayment?.receivedAt ?? o.payment?.paidAt ?? o.createdAt)
          });
        }
      }));
    }

    await Promise.all(scanTasks);
    topItems.sort(compareBillingRows);
    const total = summary.matchedCount;
    const totalPages = total > 0 ? Math.ceil(total / parsed.limit) : 1;
    const pageItems = topItems.slice(offset, offset + parsed.limit);

    return {
      summary: {
        ...summary,
        displayedCount: pageItems.length,
        truncated,
        truncatedSources
      },
      pagination: {
        page: parsed.page,
        limit: parsed.limit,
        total,
        totalPages
      },
      items: pageItems
    };
  }

  async function read(actor, rawSourceType, rawSourceId) {
    requireActiveActor(actor);
    const { sourceType, sourceId } = parseBillingDocumentParams({ sourceType: rawSourceType, sourceId: rawSourceId });
    const isAdmin = hasRole(actor.roles, 'ADMIN');
    const isStaff = hasRole(actor.roles, 'STAFF');
    const isSaleStaff = hasRole(actor.roles, 'SALE_STAFF');
    const isCustomer = hasRole(actor.roles, 'CUSTOMER');
    if (!isAdmin && !isStaff && !isSaleStaff && !isCustomer) {
      fail('FORBIDDEN', 'Billing document access denied', 403);
    }

    if (sourceType === 'BOOKING') {
      const booking = await col('bookings').findOne({ _id: oid(sourceId), counterProfileHidden: { $ne: true } });
      if (!booking) fail('RESOURCE_NOT_FOUND', 'Document not found', 404);
      if (isCustomer && !isAdmin && !isStaff && !isSaleStaff && String(booking.customerId) !== actor.userId) {
        fail('RESOURCE_NOT_FOUND', 'Document not found', 404);
      }
      if (!isAdmin && !isStaff && isSaleStaff && booking.createdChannel !== 'COUNTER') {
        fail('FORBIDDEN', 'Counter sales role can only view counter documents', 403);
      }
      const [payments, refunds] = await Promise.all([
        safeFind('payments', {
          $or: [{ bookingId: booking._id }, { 'bookingAllocations.bookingId': booking._id }],
          state: { $in: ['VERIFIED', 'COUNTER_VERIFIED', 'RECONCILIATION_REQUIRED'] }
        }, { sort: { verifiedAt: -1, receivedAt: -1, _id: -1 }, limit: 20 }),
        safeFind('refunds', {
          bookingId: booking._id,
          state: { $in: ['RECORDED', 'APPROVED', 'TRANSFER_PENDING', 'PAID'] }
        }, { sort: { recordedAt: -1, _id: -1 }, limit: 30 })
      ]);
      const userNames = await batchUsers([
        booking.customerId,
        ...payments.map(p => p.receivedBy)
      ]);
      const quote = booking.checkoutSnapshot?.quote ?? {};
      const visits = booking.checkoutSnapshot?.customerVisits ?? [];
      const baseVnd = money(quote.baseVnd);
      const surchargeVnd = money(quote.surchargeVnd);
      const grossVnd = baseVnd + surchargeVnd;
      const comboDiscountVnd = money(quote.discountVnd);
      const tierDiscountVnd = money(quote.tierDiscountVnd);
      const pickupFeeVnd = money(quote.pickupFeeVnd);
      const orderFeeVnd = money(quote.orderFeeVnd);
      const totalVnd = money(quote.totalVnd) || money(booking.paymentSnapshot?.amountVnd);
      const code = bookingReceiptCode(booking);
      const mappedPayments = payments.map(p => {
        const alloc = Array.isArray(p.bookingAllocations)
          ? p.bookingAllocations.find(entry => String(entry.bookingId) === String(booking._id))
          : null;
        const allocatedAmount = alloc ? money(alloc.amountVnd) : money(p.receiptMoney?.amountVnd);
        return {
          paymentId: String(p._id),
          method: p.provider === 'COUNTER_CASH' ? 'CASH' : (p.provider ?? 'VIETQR'),
          state: p.state,
          amountVnd: allocatedAmount,
          ...(Number.isSafeInteger(p.counterTotalVnd) && p.counterTotalVnd !== allocatedAmount
            ? { allocatedFromBasketTotalVnd: p.counterTotalVnd } : {}),
          cashGivenVnd: Number.isSafeInteger(p.cashGivenVnd) ? p.cashGivenVnd : null,
          changeVnd: Number.isSafeInteger(p.changeVnd) ? p.changeVnd : null,
          tipVnd: 0,
          paidAt: isoOrNull(p.verifiedAt ?? p.receivedAt),
          receivedByName: p.receivedBy ? (userNames.get(String(p.receivedBy)) ?? null) : null,
          transactionReference: p.providerTransactionReference ?? null
        };
      });
      const totalCollectedVnd = mappedPayments
        .filter(p => p.state !== 'RECONCILIATION_REQUIRED')
        .reduce((sum, p) => sum + p.amountVnd, 0) || (booking.paymentState === 'PAID' ? totalVnd : 0);
      if (!mappedPayments.length && booking.paymentState === 'PAID' && totalVnd > 0) {
        mappedPayments.push({
          paymentId: booking.counterReceiptId ?? `paid:${booking._id}`,
          method: booking.createdChannel === 'COUNTER' ? 'COUNTER_CASH' : (booking.paymentMode ?? 'PREPAID'),
          state: booking.createdChannel === 'COUNTER' ? 'COUNTER_VERIFIED' : 'VERIFIED',
          amountVnd: totalVnd,
          cashGivenVnd: null,
          changeVnd: null,
          tipVnd: 0,
          paidAt: isoOrNull(booking.paidAt ?? booking.createdAt),
          receivedByName: null,
          transactionReference: null
        });
      }
      const totalRefundedVnd = refunds.reduce((sum, r) => sum + money(r.amountVnd), 0);
      const hasRecon = mappedPayments.some(p => p.state === 'RECONCILIATION_REQUIRED');
      const paymentStatus = bookingPaymentStatus(booking, totalCollectedVnd, hasRecon);
      const invoiceStatus = booking.paymentState === 'PAID' || booking.state === 'COMPLETED' ? 'PENDING_PROVIDER_CONFIG' : 'NOT_DUE';
      const locations = [...new Set(visits.map(v => v.location).filter(Boolean))];
      return {
        documentType: 'PAYMENT_RECEIPT',
        legalDisclaimer: LEGAL_DISCLAIMER,
        receiptNumber: `PT-${code}`,
        sourceType: 'BOOKING',
        sourceId: String(booking._id),
        referenceCode: code,
        bookingChannel: booking.createdChannel ?? 'ONLINE',
        serviceLocation: locations.length === 1 ? locations[0] : (locations.length > 1 ? 'MIXED' : 'HOME'),
        executionWorkflow: 'VISIT_BASED',
        customer: {
          name: booking.customerId ? (userNames.get(String(booking.customerId)) ?? 'Khách hàng') : 'Khách hàng',
          isCounterProfile: booking.createdChannel === 'COUNTER'
        },
        pets: [...new Set(visits.flatMap(v => (v.snapshots?.pets ?? []).map(p => p?.name).filter(Boolean)))],
        scheduleSummary: {
          visitCount: visits.length || booking.originalVisitCount || 0,
          firstStartAt: isoOrNull(visits[0]?.startAt),
          serviceNames: [...new Set(visits.map(v => v.snapshots?.serviceName).filter(Boolean))]
        },
        lineItems: {
          baseVnd,
          surchargeVnd,
          grossVnd,
          comboBps: Number.isSafeInteger(quote.comboBps) ? quote.comboBps : 0,
          comboDiscountVnd,
          tierCode: quote.tier?.code ?? null,
          tierDiscountBps: Number.isSafeInteger(quote.tier?.discountBps) ? quote.tier.discountBps : 0,
          tierDiscountVnd,
          pickupFeeVnd,
          orderFeeVnd,
          postCheckInSurchargeVnd: 0,
          agreedSurcharges: [],
          totalVnd
        },
        payments: mappedPayments,
        refunds: refunds.map(r => ({
          id: String(r._id),
          amountVnd: money(r.amountVnd),
          state: r.state ?? 'RECORDED',
          sourceType: r.sourceType ?? null,
          reason: r.reason ?? null,
          recordedAt: isoOrNull(r.recordedAt)
        })),
        summary: {
          totalServiceValueVnd: totalVnd,
          totalCollectedVnd,
          totalRefundedVnd,
          remainingDueVnd: paymentStatus === 'PAID' || paymentStatus === 'NO_CHARGE' ? 0 : Math.max(0, totalVnd - totalCollectedVnd),
          tipVnd: 0,
          paymentStatus
        },
        invoice: buildInvoiceInfo(invoiceStatus)
      };
    }

    if (sourceType === 'GROOMING') {
      const doc = await col('groomingappointments').findOne({ _id: oid(sourceId), counterProfileHidden: { $ne: true } });
      if (!doc) fail('RESOURCE_NOT_FOUND', 'Document not found', 404);
      if (isCustomer && !isAdmin && !isStaff && !isSaleStaff && String(doc.customerId) !== actor.userId) {
        fail('RESOURCE_NOT_FOUND', 'Document not found', 404);
      }
      if (!isAdmin && !isStaff && isSaleStaff && doc.createdChannel !== 'COUNTER') {
        fail('FORBIDDEN', 'Counter sales role can only view counter documents', 403);
      }
      const payable = calculateGroomingPayable(doc);
      const [payments, refunds] = await Promise.all([
        safeFind('payments', {
          $or: [{ groomingAppointmentId: doc._id }, ...(doc.counterCheckoutId ? [{ counterReceiptId: doc.counterCheckoutId }] : [])],
          state: { $in: ['VERIFIED', 'COUNTER_VERIFIED', 'RECONCILIATION_REQUIRED'] }
        }, { sort: { verifiedAt: -1, receivedAt: -1, _id: -1 }, limit: 20 }),
        safeFind('refunds', {
          appointmentId: doc._id,
          state: { $in: ['RECORDED', 'APPROVED', 'TRANSFER_PENDING', 'PAID'] }
        }, { sort: { recordedAt: -1, _id: -1 }, limit: 30 })
      ]);
      const userNames = await batchUsers([
        doc.customerId,
        doc.prepaid?.receivedBy,
        ...(doc.shopPayments ?? []).map(p => p.receivedBy)
      ]);
      const paymentLines = [];
      if (doc.createdChannel === 'COUNTER' && doc.prepaid) {
        paymentLines.push({
          paymentId: doc.prepaid.receiptId ?? doc.counterCheckoutId ?? `prepaid:${doc._id}`,
          method: doc.prepaid.method === 'COUNTER_CASH' ? 'CASH' : 'VIETQR',
          state: 'COUNTER_VERIFIED',
          amountVnd: money(doc.prepaid.amountVnd),
          cashGivenVnd: null,
          changeVnd: null,
          tipVnd: 0,
          paidAt: isoOrNull(doc.prepaid.paidAt),
          receivedByName: doc.prepaid.receivedBy ? (userNames.get(String(doc.prepaid.receivedBy)) ?? null) : null,
          transactionReference: payments.find(p => p.counterReceiptId === doc.counterCheckoutId)?.providerTransactionReference ?? null,
          label: 'Trả trước tại quầy'
        });
      }
      for (const sp of doc.shopPayments ?? []) {
        paymentLines.push({
          paymentId: sp.paymentId,
          method: sp.method,
          state: 'VERIFIED',
          amountVnd: money(sp.amountVnd),
          cashGivenVnd: Number.isSafeInteger(sp.cashGivenVnd) ? sp.cashGivenVnd : null,
          changeVnd: Number.isSafeInteger(sp.changeVnd) ? sp.changeVnd : null,
          tipVnd: money(sp.tipVnd),
          paidAt: isoOrNull(sp.paidAt),
          receivedByName: sp.receivedBy ? (userNames.get(String(sp.receivedBy)) ?? null) : null,
          transactionReference: sp.providerTransactionReference ?? null,
          label: 'Thanh toán tại cửa hàng'
        });
      }
      if (!paymentLines.length && doc.payment?.amountVnd > 0) {
        paymentLines.push({
          paymentId: `legacy:${doc._id}`,
          method: doc.payment.method ?? 'CASH',
          state: 'VERIFIED',
          amountVnd: money(doc.payment.amountVnd),
          cashGivenVnd: Number.isSafeInteger(doc.payment.cashGivenVnd) ? doc.payment.cashGivenVnd : null,
          changeVnd: Number.isSafeInteger(doc.payment.changeVnd) ? doc.payment.changeVnd : null,
          tipVnd: money(doc.payment.tipVnd),
          paidAt: isoOrNull(doc.payment.paidAt),
          receivedByName: doc.payment.receivedBy ? (userNames.get(String(doc.payment.receivedBy)) ?? null) : null,
          transactionReference: null,
          label: 'Thanh toán tại cửa hàng'
        });
      }
      const agreedSurcharges = (doc.pets ?? [])
        .filter(pet => pet.surchargeConsent === true && money(pet.surchargeVnd) > 0)
        .map(pet => ({
          petName: pet.petSnapshot?.name ?? 'Thú cưng',
          label: pet.surchargeLabel ?? pet.surchargeRuleCode ?? 'Phụ phí phát sinh',
          amountVnd: money(pet.surchargeVnd),
          reason: pet.surchargeReason ?? null,
          policyVersion: pet.surchargePolicyVersion ?? null,
          consentMethod: pet.surchargeConsentMethod ?? null,
          consentedAt: isoOrNull(pet.surchargeConsentAt)
        }));
      const hasRecon = payments.some(p => p.state === 'RECONCILIATION_REQUIRED');
      const groomingSummary = computeGroomingBillingSummary(doc, payable, hasRecon);
      const totalRefundedVnd = refunds.reduce((sum, r) => sum + money(r.amountVnd), 0);
      const invoiceStatus = groomingSummary.paymentStatus === 'PAID' || groomingSummary.paymentStatus === 'PARTIAL' || ['HANDED_BACK_PAID', 'NOT_PAID'].includes(doc.status)
        ? 'PENDING_PROVIDER_CONFIG' : 'NOT_DUE';
      return {
        documentType: 'PAYMENT_RECEIPT',
        legalDisclaimer: LEGAL_DISCLAIMER,
        receiptNumber: `PT-${doc.code}`,
        sourceType: 'GROOMING',
        sourceId: String(doc._id),
        referenceCode: doc.code,
        bookingChannel: doc.createdChannel ?? 'ONLINE',
        serviceLocation: 'FACILITY',
        executionWorkflow: 'GROOMING',
        customer: {
          name: doc.customerId ? (userNames.get(String(doc.customerId)) ?? 'Khách hàng') : 'Khách hàng',
          isCounterProfile: doc.createdChannel === 'COUNTER'
        },
        pets: (doc.pets ?? []).map(p => p.petSnapshot?.name).filter(Boolean),
        scheduleSummary: {
          visitCount: 1,
          firstStartAt: isoOrNull(doc.slot?.startAt),
          serviceNames: [...new Set((doc.pets ?? []).flatMap(p => (p.services ?? []).map(s => s.name)).filter(Boolean))]
        },
        lineItems: {
          baseVnd: payable.valid && payable.serviceSubtotalVnd > 0 ? payable.serviceSubtotalVnd : money(doc.pricing?.subtotalVnd),
          surchargeVnd: 0,
          grossVnd: payable.valid && payable.serviceSubtotalVnd > 0 ? payable.serviceSubtotalVnd : money(doc.pricing?.subtotalVnd),
          comboBps: 0,
          comboDiscountVnd: 0,
          tierCode: doc.tier?.code ?? null,
          tierDiscountBps: doc.tier?.discountBlockedReason ? 0 : (doc.tier?.discountBps ?? 0),
          tierDiscountVnd: payable.valid ? payable.tierDiscountVnd : money(doc.pricing?.tierDiscountVnd),
          pickupFeeVnd: payable.valid ? payable.pickupFeeVnd : money(doc.pricing?.pickupFeeVnd),
          orderFeeVnd: 0,
          postCheckInSurchargeVnd: payable.valid ? payable.surchargeVnd : agreedSurcharges.reduce((s, x) => s + x.amountVnd, 0),
          agreedSurcharges,
          totalVnd: groomingSummary.totalServiceValueVnd
        },
        payments: paymentLines,
        refunds: refunds.map(r => ({
          id: String(r._id),
          amountVnd: money(r.amountVnd),
          state: r.state ?? 'RECORDED',
          sourceType: r.sourceType ?? null,
          reason: r.reason ?? null,
          recordedAt: isoOrNull(r.recordedAt)
        })),
        summary: {
          totalServiceValueVnd: groomingSummary.totalServiceValueVnd,
          totalCollectedVnd: groomingSummary.totalCollectedVnd,
          totalRefundedVnd,
          remainingDueVnd: groomingSummary.remainingDueVnd,
          tipVnd: groomingSummary.tipVnd,
          paymentStatus: groomingSummary.paymentStatus
        },
        invoice: buildInvoiceInfo(invoiceStatus)
      };
    }

    // PRODUCT_ORDER
    if (!isAdmin && !isSaleStaff && !isCustomer) {
      fail('FORBIDDEN', 'Role cannot access product order receipts', 403);
    }
    const order = await col('productorders').findOne({ _id: oid(sourceId) });
    if (!order) fail('RESOURCE_NOT_FOUND', 'Document not found', 404);
    if (isCustomer && !isAdmin && !isSaleStaff && String(order.customerId) !== actor.userId) {
      fail('RESOURCE_NOT_FOUND', 'Document not found', 404);
    }
    if (!isAdmin && isSaleStaff && order.channel !== 'COUNTER') {
      fail('FORBIDDEN', 'Counter sales role can only view counter documents', 403);
    }
    const userNames = await batchUsers([order.customerId, order.cashPayment?.receivedBy, order.counterCreatedBy]);
    const receipts = order.payment?.receipts ?? [];
    const paymentLines = [];
    if (order.cashPayment) {
      paymentLines.push({
        paymentId: `order-cash:${order._id}`,
        method: 'CASH',
        state: 'VERIFIED',
        amountVnd: money(order.cashPayment.amount),
        cashGivenVnd: null,
        changeVnd: null,
        tipVnd: 0,
        paidAt: isoOrNull(order.cashPayment.receivedAt),
        receivedByName: order.cashPayment.receivedBy ? (userNames.get(String(order.cashPayment.receivedBy)) ?? null) : null,
        transactionReference: null
      });
    } else if (order.paid) {
      const verified = receipts.find(r => r.state === 'VERIFIED');
      paymentLines.push({
        paymentId: verified?.eventId ?? `order-pay:${order._id}`,
        method: order.paymentMethod ?? 'PREPAID',
        state: 'VERIFIED',
        amountVnd: money(order.total),
        cashGivenVnd: null,
        changeVnd: null,
        tipVnd: 0,
        paidAt: isoOrNull(order.payment?.paidAt ?? verified?.receivedAt),
        receivedByName: null,
        transactionReference: verified?.transactionReference ?? null
      });
    }
    const hasRecon = receipts.some(r => r.state === 'RECONCILIATION_REQUIRED');
    const paymentStatus = productPaymentStatus(order, hasRecon);
    const invoiceStatus = order.paid || ['DELIVERED', 'PICKED_UP', 'COMPLETED'].includes(order.status)
      ? 'PENDING_PROVIDER_CONFIG' : 'NOT_DUE';
    return {
      documentType: 'PAYMENT_RECEIPT',
      legalDisclaimer: LEGAL_DISCLAIMER,
      receiptNumber: `PT-${order.code}`,
      sourceType: 'PRODUCT_ORDER',
      sourceId: String(order._id),
      referenceCode: order.code,
      bookingChannel: order.channel === 'COUNTER' ? 'COUNTER' : 'ONLINE',
      serviceLocation: order.channel === 'COUNTER' || order.receiveMethod === 'PICKUP' ? 'FACILITY' : 'HOME',
      executionWorkflow: 'PRODUCT_SALE',
      customer: {
        name: order.counterCustomerName || (order.customerId ? (userNames.get(String(order.customerId)) ?? 'Khách hàng') : 'Khách lẻ tại quầy'),
        isCounterProfile: order.channel === 'COUNTER'
      },
      pets: [],
      scheduleSummary: { visitCount: 0, firstStartAt: isoOrNull(order.createdAt), serviceNames: ['Mua sản phẩm'] },
      lineItems: {
        baseVnd: money(order.subtotal),
        surchargeVnd: 0,
        grossVnd: money(order.subtotal),
        comboBps: 0,
        comboDiscountVnd: 0,
        tierCode: order.tierCode ?? null,
        tierDiscountBps: 0,
        tierDiscountVnd: money(order.tierDiscount),
        pickupFeeVnd: money(order.shippingFee),
        orderFeeVnd: 0,
        postCheckInSurchargeVnd: 0,
        agreedSurcharges: [],
        items: (order.lines ?? []).map(l => ({
          name: l.productName ?? l.name ?? 'Sản phẩm',
          quantity: l.quantity ?? 1,
          unitPriceVnd: money(l.unitPrice ?? l.sellingPrice),
          lineTotalVnd: money(l.lineTotal)
        })),
        totalVnd: money(order.total)
      },
      payments: paymentLines,
      refunds: [],
      summary: {
        totalServiceValueVnd: money(order.total),
        totalCollectedVnd: order.paid ? money(order.total) : 0,
        totalRefundedVnd: 0,
        remainingDueVnd: paymentStatus === 'PAID' || paymentStatus === 'NO_CHARGE' ? 0 : money(order.total),
        tipVnd: 0,
        paymentStatus
      },
      invoice: buildInvoiceInfo(invoiceStatus)
    };
  }

  async function recordPrintAudit(actor, rawSourceType, rawSourceId, body = {}) {
    const doc = await read(actor, rawSourceType, rawSourceId);
    const { paperSize } = parsePrintAuditBody(body);
    const at = now();
    const minuteBucket = Math.floor(at.getTime() / 60000);
    const eventId = `doc-print:${digest([actor.userId, doc.sourceType, doc.sourceId, paperSize, String(minuteBucket)])}`;
    const eventsExists = await connection.db.listCollections({ name: 'financesourceevents' }, { nameOnly: true }).toArray();
    if (eventsExists.length) {
      await col('financesourceevents').updateOne(
        { _id: eventId },
        {
          $setOnInsert: {
            _id: eventId,
            type: 'BILLING_DOCUMENT_PRINTED',
            bookingId: doc.sourceType === 'BOOKING' || doc.sourceType === 'GROOMING' ? doc.sourceId : null,
            actorId: actor.userId,
            resourceId: `${doc.receiptNumber}:${paperSize}`,
            at
          }
        },
        { upsert: true }
      );
    }
    return {
      recorded: true,
      eventId,
      receiptNumber: doc.receiptNumber,
      paperSize,
      at: at.toISOString()
    };
  }

  return Object.freeze({ list, read, recordPrintAudit });
}
