import { createHash, randomInt } from 'node:crypto';
import { Types } from 'mongoose';
import { AppError } from '../../utils/app-error.js';
import { FIXTURE_PAYMENT_SIMULATED_CODE, hasAnyFixtureAccount, isFixtureKey } from '../fixture-isolation.service.js';
import {
  GROOMING_DISPLAY_REFUND_SOURCE_TYPES, GROOMING_FINISHED_PET_STATUSES, GROOMING_IDEMPOTENCY_KEY,
  GROOMING_LATE_VIETQR_REFUND_SOURCE_TYPE
} from '../../constants/grooming.js';
import {
  groomingCashPaymentInput, groomingCompleteHandBackInput, groomingDeliveredInput,
  groomingHandBackUnpaidInput, groomingPetHandBackInput, groomingVietQrCancelInput, groomingVietQrPaymentInput
} from '../../validators/grooming-staff.validator.js';
import { digest } from '../../validators/pet-care.validator.js';
import { createDomainNotifications } from '../notifications/domain-notifications.service.js';
import { createUnitOfWork } from '../unit-of-work.service.js';
import { financeSourceModels } from '../../models/finance-source.model.js';
import { canRecoverUnpublishedAttempt, runPaymentLinkAttempt } from '../booking-proposals/booking-payment-attempt.js';
import { calculateGroomingPayable } from './grooming-payable.service.js';

const oid = value => new Types.ObjectId(String(value));
const validId = value => typeof value === 'string' && /^[0-9a-f]{24}$/i.test(value);
const fail = (code, message, status = 409, details = {}) => { throw new AppError(status, code, message, details); };
const FINISHED_STATUSES = new Set(GROOMING_FINISHED_PET_STATUSES);
const VIETQR_TTL_MS = 15 * 60 * 1000;
const sha256 = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

function areAllPetsFinished(doc) {
  const pets = Array.isArray(doc?.pets) ? doc.pets : [];
  return pets.length > 0 && pets.every(pet => FINISHED_STATUSES.has(pet.status))
    && pets.some(pet => pet.status === 'READY' || pet.status === 'STOPPED');
}

function paymentWindow(doc, payable) {
  const isHandBackWindow = doc?.status === 'CHECKED_IN' && areAllPetsFinished(doc);
  const closed = ['CLOSED_NO_CHARGE', 'CANCELLED', 'NO_SHOW'].includes(doc?.status);
  const isUnpaidDebt = !closed && (doc?.status === 'NOT_PAID'
    || (Boolean(doc?.handedBackAt) && payable.remainingDueVnd > 0));
  return { isHandBackWindow, isUnpaidDebt };
}

function paymentRecordedCode(isUnpaidDebt) {
  return isUnpaidDebt ? 'MSG209' : 'MSG139';
}

function canReceiveTip(doc, payable) {
  return doc?.status !== 'HANDED_BACK_PAID' && payable.readyPetCount > 0;
}

function buildPaymentSummaryField(doc, shopPayments, tips, lastEntry) {
  const shopPaidTotal = shopPayments.reduce((sum, item) => sum + item.amountVnd, 0);
  const tipTotal = tips.reduce((sum, item) => sum + item.amountVnd, 0);
  const isCounterPrepaid = doc.createdChannel === 'COUNTER' && Boolean(doc.prepaid);
  const prepaidAmount = isCounterPrepaid ? (doc.prepaid.amountVnd ?? 0) : 0;
  return {
    method: lastEntry.method,
    paidAt: lastEntry.paidAt,
    // Keep legacy payment.amountVnd aligned with prepaid + shopPaid for counter bookings and shopPaid for online.
    amountVnd: isCounterPrepaid ? prepaidAmount + shopPaidTotal : shopPaidTotal,
    tipVnd: tipTotal,
    ...(Number.isSafeInteger(lastEntry.cashGivenVnd) ? { cashGivenVnd: lastEntry.cashGivenVnd } : {}),
    ...(Number.isSafeInteger(lastEntry.changeVnd) ? { changeVnd: lastEntry.changeVnd } : {}),
    ...(lastEntry.payosOrderCode ? { payosOrderCode: lastEntry.payosOrderCode } : {}),
    ...(lastEntry.receivedBy ? { receivedBy: lastEntry.receivedBy } : {})
  };
}

function generateOrderCode(nowMs) {
  const base = Math.floor(nowMs / 1000) % 100000000;
  return Number(`${base}${String(randomInt(1000, 9999))}`);
}

// UC-60 Hand Back Pet and Take Payment (R3 screen 22.2.2, GBR-11, GBR-40, GBR-51, GBR-53).
// Owns hand-back summary, cash & VietQR payment recording, Pet Sitter tips (separate from payroll and debt),
// per-pet hand-back confirmation, closing (paid / zero-charge / unpaid debt), debt settlement, and home delivery.
export function createGroomingHandBack({
  connection,
  clock = Date.now,
  payos = null,
  webOrigin = 'http://127.0.0.1:4701'
}) {
  const col = name => connection.db.collection(name);
  const unit = createUnitOfWork(connection);
  const notifications = createDomainNotifications({ connection });
  const { FinanceSourceCommand: commands, FinanceSourceEvent: events } = financeSourceModels(connection);
  const now = () => new Date(clock());

  async function retryDuplicate(work) {
    for (let attempt = 0; ; attempt += 1) {
      try { return await unit.run(work); }
      catch (error) {
        if (error?.code !== 11000 || attempt >= 3) throw error;
      }
    }
  }

  async function lockIntent(intent, session, fields = {}) {
    const changed = await col('paymentintents').updateOne(
      { _id: intent._id, state: intent.state, version: intent.version },
      { ...(Object.keys(fields).length ? { $set: fields } : {}), $inc: { version: 1 } },
      { session }
    );
    if (changed.matchedCount !== 1) fail('INTENT_CHANGED_DURING_WEBHOOK', 'Payment intent changed', 409);
  }

  function assertStaffRole(actor) {
    if (!validId(actor?.userId) || actor.state !== 'ACTIVE' ||
      !actor.roles?.some(value => ['STAFF', 'ADMIN'].includes(value))) {
      fail('FORBIDDEN', 'Staff or Admin required', 403);
    }
  }

  async function authorizeStaff(actor, session) {
    assertStaffRole(actor);
    const user = await col('users').findOneAndUpdate(
      { _id: oid(actor.userId), state: 'ACTIVE', roles: { $in: ['STAFF', 'ADMIN'] }, synthetic: { $ne: true } },
      { $inc: { schedulingGuardVersion: 1 } },
      { session, returnDocument: 'after' }
    );
    if (!user) fail('FORBIDDEN', 'Active Staff required', 403);
    return user;
  }

  async function loadDoc(appointmentId, session = null) {
    if (!validId(appointmentId)) fail('VALIDATION_FAILED', 'Invalid grooming appointment ID', 422);
    const doc = await col('groomingappointments').findOne({ _id: oid(appointmentId) }, { session });
    if (!doc) fail('RESOURCE_NOT_FOUND', 'Grooming appointment not found', 404);
    return doc;
  }

  function assertVersion(doc, expectedVersion) {
    if (expectedVersion !== undefined && (doc.version ?? 0) !== expectedVersion) {
      fail('VERSION_CONFLICT', 'Grooming appointment changed', 409);
    }
  }

  // Materialize the legacy summary before appending the first itemized receipt.
  // Its date/reference remain historical; payment becomes a derived summary afterwards.
  async function buildExistingLedger(doc, payable, session) {
    const payment = doc.payment ?? {};
    const rawPaidAt = payment.paidAt ?? doc.handedBackAt ?? doc.updatedAt ?? doc.createdAt;
    const paidAtMs = rawPaidAt instanceof Date
      ? +rawPaidAt
      : (typeof rawPaidAt === 'string' ? Date.parse(rawPaidAt) : NaN);
    const paidAt = Number.isFinite(paidAtMs)
      ? (rawPaidAt instanceof Date ? rawPaidAt : new Date(paidAtMs))
      : null;
    const method = payment.method ?? 'CASH';
    const hasShopPayments = Array.isArray(doc.shopPayments) && doc.shopPayments.length > 0;
    const hasTips = Array.isArray(doc.tips) && doc.tips.length > 0;
    const legacyTipVnd = hasTips ? payable.tipVnd : (payment.tipVnd ?? 0);
    const needsLegacyShopRow = !hasShopPayments && (payable.paidVnd > 0 || legacyTipVnd > 0);
    const needsLegacyTipRow = !hasTips && legacyTipVnd > 0;
    const paymentId = `legacy:${String(doc._id)}`;
    let shopPayments = hasShopPayments ? doc.shopPayments : [];
    if ((needsLegacyShopRow || needsLegacyTipRow) && !paidAt) {
      fail('GROOMING_PAYMENT_REVIEW_REQUIRED', 'Khoản thu cũ thiếu ngày ghi nhận. Cần kiểm tra trước khi thu thêm.', 409);
    }
    if (needsLegacyShopRow) {
      let reference = payment.providerTransactionReference;
      if (!reference && payment.payosOrderCode) {
        const orderCode = String(payment.payosOrderCode);
        const orderCodes = [orderCode, Number(orderCode)].filter(value => typeof value === 'string' || Number.isSafeInteger(value));
        const priorIntent = await col('paymentintents').findOne({
          groomingAppointmentId: doc._id, provider: 'PAYOS', providerReference: orderCode
        }, { session, projection: { _id: 1 }, maxTimeMS: 2000 });
        const matches = await col('payments').find({
          provider: 'PAYOS', state: 'VERIFIED', counterReceiptId: null,
          $or: [
            { groomingAppointmentId: doc._id, payosOrderCode: { $in: orderCodes } },
            { groomingAppointmentId: doc._id, providerOrderCode: { $in: orderCodes } },
            ...(priorIntent ? [{ intentId: priorIntent._id }] : [])
          ]
        }, { session, projection: { providerTransactionReference: 1 }, maxTimeMS: 2000 }).limit(2).toArray();
        const references = [...new Set(matches.map(row => row.providerTransactionReference).filter(Boolean))];
        if (matches.length === 1 && references.length === 1) reference = references[0];
      }
      shopPayments = [{
        paymentId, method, amountVnd: payable.paidVnd, tipVnd: legacyTipVnd, paidAt,
        ...Object.fromEntries(['receivedBy', 'cashGivenVnd', 'changeVnd', 'payosOrderCode']
          .filter(field => payment[field] !== undefined).map(field => [field, payment[field]])),
        ...(reference ? { providerTransactionReference: reference } : {})
      }];
    }
    const tips = hasTips ? doc.tips : needsLegacyTipRow ? [{
      tipId: `legacy-tip:${String(doc._id)}`, amountVnd: legacyTipVnd, method, paidAt,
      ...(!hasShopPayments && shopPayments.length ? { paymentId } : {}),
      ...(payment.receivedBy ? { receivedBy: payment.receivedBy } : {}),
      ...(payment.tipSitterId ? { sitterId: payment.tipSitterId } : {})
    }] : [];
    return { shopPayments, tips };
  }

  async function buildSummaryView(doc) {
    const payable = calculateGroomingPayable(doc);
    if (!payable.valid) fail('GROOMING_PAYMENT_REVIEW_REQUIRED', 'Grooming payment figures need review', 409);
    const allFinished = areAllPetsFinished(doc);
    const allHandedBack = (doc.pets ?? []).length > 0 && (doc.pets ?? []).every(pet => Boolean(pet.handedBack));
    const sitterIds = [...new Set([
      ...(doc.pets ?? []).flatMap(pet => [pet.assignedSitterId, pet.reservedSitterId])
    ].filter(Boolean).map(String))].filter(validId);

    const [users, latestIntent, refundRows, reconciliationRows] = await Promise.all([
      sitterIds.length
        ? col('users').find({ _id: { $in: sitterIds.map(oid) } }, { projection: { displayName: 1 }, maxTimeMS: 2000 }).toArray()
        : [],
      col('paymentintents').findOne(
        { groomingAppointmentId: doc._id, kind: 'GROOMING_PAYMENT' },
        { sort: { createdAt: -1, _id: -1 }, maxTimeMS: 2000 }
      ),
      col('refunds').find(
        { appointmentId: doc._id, sourceType: { $in: GROOMING_DISPLAY_REFUND_SOURCE_TYPES } },
        { projection: { _id: 1, kind: 1, amountVnd: 1, state: 1, recordedAt: 1, sourceType: 1, providerTransactionReference: 1, reason: 1 }, maxTimeMS: 2000 }
      ).sort({ recordedAt: -1, _id: -1 }).limit(100).toArray(),
      col('payments').find(
        { groomingAppointmentId: doc._id, provider: 'PAYOS', state: 'RECONCILIATION_REQUIRED' },
        {
          projection: {
            _id: 1, intentId: 1, providerTransactionReference: 1, reconcileReason: 1,
            lateRefundId: 1, receiptMoney: 1, receivedAt: 1
          },
          maxTimeMS: 2000
        }
      ).sort({ receivedAt: -1, _id: -1 }).limit(20).toArray()
    ]);

    const userNames = new Map(users.map(u => [String(u._id), u.displayName ?? 'Người chăm sóc']));
    const { isHandBackWindow, isUnpaidDebt } = paymentWindow(doc, payable);
    const canTakePayment = (isHandBackWindow || isUnpaidDebt) && payable.remainingDueVnd > 0;
    const canTakeTipOnly = isHandBackWindow && payable.remainingDueVnd === 0 && payable.readyPetCount > 0;
    const hasPendingVietQr = latestIntent?.state === 'PENDING'
      && (!(latestIntent.expiresAt instanceof Date) || latestIntent.expiresAt > now());
    const canCompleteHandBack = isHandBackWindow && allHandedBack && payable.remainingDueVnd === 0;
    const canHandBackUnpaid = isHandBackWindow && allHandedBack && payable.remainingDueVnd > 0;
    const canMarkDelivered = Boolean(doc.pickup) && !doc.pickup.deliveredAt
      && (isHandBackWindow || ['HANDED_BACK_PAID', 'NOT_PAID', 'CLOSED_NO_CHARGE'].includes(doc.status));

    return {
      appointmentId: String(doc._id),
      code: doc.code,
      status: doc.status,
      version: doc.version ?? 0,
      createdChannel: doc.createdChannel ?? 'ONLINE',
      handedBackAt: doc.handedBackAt ?? null,
      closedAt: doc.closedAt ?? null,
      unpaidReason: doc.unpaidReason ?? null,
      outstandingAmountVnd: payable.remainingDueVnd,
      allPetsFinished: allFinished,
      allPetsHandedBack: allHandedBack,
      canTakePayment,
      canTakeTipOnly,
      hasPendingVietQr,
      canCompleteHandBack,
      canHandBackUnpaid,
      canMarkDelivered,
      payable,
      tier: {
        code: doc.tier?.code ?? null,
        discountBps: doc.tier?.discountBlockedReason ? 0 : (doc.tier?.discountBps ?? 0),
        discountBlockedReason: doc.tier?.discountBlockedReason ?? null
      },
      pickup: doc.pickup ? {
        addressText: doc.pickup.addressText ?? null,
        feeVnd: doc.pickup.feeVnd ?? 0,
        pickedUpAt: doc.pickup.pickedUpAt ?? null,
        deliveredAt: doc.pickup.deliveredAt ?? null
      } : null,
      pets: (doc.pets ?? []).map(pet => {
        const assignedId = pet.assignedSitterId ? String(pet.assignedSitterId) : null;
        return {
          id: String(pet._id),
          name: pet.petSnapshot?.name ?? 'Thú cưng',
          status: pet.status,
          services: (pet.services ?? []).map(s => s.name),
          finalPriceVnd: pet.finalPriceVnd,
          surchargeLabel: pet.surchargeLabel ?? null,
          surchargeVnd: pet.surchargeConsent === true ? (pet.surchargeVnd ?? 0) : 0,
          surchargeConsent: typeof pet.surchargeConsent === 'boolean' ? pet.surchargeConsent : null,
          assignedSitterId: assignedId,
          assignedSitterName: assignedId ? (userNames.get(assignedId) ?? null) : null,
          handedBack: Boolean(pet.handedBack),
          handedBackAt: pet.handedBackAt ?? null,
          stopReason: pet.stopReason ?? null
        };
      }),
      shopPayments: (doc.shopPayments ?? []).map(item => ({
        paymentId: item.paymentId,
        method: item.method,
        amountVnd: item.amountVnd,
        tipVnd: item.tipVnd ?? 0,
        cashGivenVnd: item.cashGivenVnd ?? null,
        changeVnd: item.changeVnd ?? null,
        paidAt: item.paidAt,
        payosOrderCode: item.payosOrderCode ?? null
      })),
      tips: (doc.tips ?? []).map(tip => ({
        tipId: tip.tipId,
        amountVnd: tip.amountVnd,
        method: tip.method,
        paidAt: tip.paidAt,
        paymentId: tip.paymentId ?? null
      })),
      activeVietQr: latestIntent ? {
        intentId: String(latestIntent._id),
        orderCode: latestIntent.providerReference,
        state: latestIntent.state,
        linkState: latestIntent.linkState ?? null,
        amountVnd: latestIntent.amountVnd,
        billAmountVnd: latestIntent.billAmountVnd,
        tipVnd: latestIntent.tipVnd ?? 0,
        qrCode: latestIntent.qrCode ?? null,
        checkoutUrl: latestIntent.checkoutUrl ?? null,
        expiresAt: latestIntent.expiresAt ?? null,
        failureCode: latestIntent.failureCode ?? null
      } : null,
      refunds: refundRows.map(row => ({
        id: row._id,
        kind: row.kind,
        amountVnd: row.amountVnd,
        state: row.state,
        sourceType: row.sourceType,
        ...(row.providerTransactionReference ? { providerTransactionReference: row.providerTransactionReference } : {}),
        ...(row.reason ? { reason: row.reason } : {}),
        recordedAt: row.recordedAt
      })),
      reconciliationPayments: reconciliationRows.map(row => ({
        paymentId: String(row._id),
        intentId: row.intentId ? String(row.intentId) : null,
        amountVnd: row.receiptMoney?.amountVnd ?? 0,
        currency: row.receiptMoney?.currency ?? 'VND',
        providerTransactionReference: row.providerTransactionReference ?? null,
        reconcileReason: row.reconcileReason ?? null,
        lateRefundId: row.lateRefundId ?? null,
        receivedAt: row.receivedAt ?? null
      }))
    };
  }

  function validatePaymentPreconditions(doc, payable, { amountVnd, tipVnd }) {
    const { isHandBackWindow, isUnpaidDebt } = paymentWindow(doc, payable);
    if (!isHandBackWindow && !isUnpaidDebt) {
      fail('GROOMING_HAND_BACK_NOT_READY', 'Chỉ thu tiền khi tất cả thú cưng trong lịch đã kết thúc.', 409);
    }
    if (tipVnd > 0 && !canReceiveTip(doc, payable)) {
      const message = doc.status === 'HANDED_BACK_PAID'
        ? 'Lịch đã trả thú và đóng chỉ được thu nợ, không nhận thêm tip.'
        : 'Chỉ nhận tip khi có bé đã hoàn tất dịch vụ (Ready).';
      fail('VALIDATION_FAILED', message, 422, { field: 'tipVnd' });
    }
    const billAmountVnd = amountVnd ?? payable.remainingDueVnd;
    if (payable.remainingDueVnd > 0) {
      if (billAmountVnd <= 0 || billAmountVnd > payable.remainingDueVnd) {
        fail('VALIDATION_FAILED', 'Số tiền thu phải lớn hơn 0 và không vượt quá số tiền còn phải thu.', 422, { field: 'amountVnd' });
      }
    } else {
      if (tipVnd === 0) fail('GROOMING_ALREADY_PAID', 'Lịch hẹn này đã thu đủ tiền.', 409);
      if (billAmountVnd > 0) {
        fail('VALIDATION_FAILED', 'Lịch đã trả đủ, số tiền thu cho lịch phải bằng 0.', 422, { field: 'amountVnd' });
      }
      if (!isHandBackWindow) fail('GROOMING_ALREADY_PAID', 'Lịch hẹn này đã thu đủ tiền.', 409);
    }
    return { billAmountVnd, isUnpaidDebt };
  }

  async function getSummary(actor, appointmentId) {
    assertStaffRole(actor);
    const doc = await loadDoc(appointmentId);
    return buildSummaryView(doc);
  }

  async function recordCashPayment(actor, appointmentId, body) {
    const input = groomingCashPaymentInput(body);
    return unit.run(async session => {
      await authorizeStaff(actor, session);
      const doc = await loadDoc(appointmentId, session);
      assertVersion(doc, input.expectedVersion);
      const payable = calculateGroomingPayable(doc);
      if (!payable.valid) fail('GROOMING_PAYMENT_REVIEW_REQUIRED', 'Grooming payment figures need review', 409);

      const { billAmountVnd, isUnpaidDebt } = validatePaymentPreconditions(doc, payable, input);
      const totalRequiredCash = billAmountVnd + input.tipVnd;
      if (input.cashGivenVnd < totalRequiredCash) {
        fail('VALIDATION_FAILED', 'Số tiền khách đưa nhỏ hơn tổng số tiền cần thanh toán.', 422, { field: 'cashGivenVnd' });
      }
      const changeVnd = input.cashGivenVnd - totalRequiredCash;
      const at = now();
      const paymentId = `cash:${String(doc._id)}:${doc.version ?? 0}:${at.getTime()}`;
      const newShopPayment = {
        paymentId,
        method: 'CASH',
        amountVnd: billAmountVnd,
        tipVnd: input.tipVnd,
        cashGivenVnd: input.cashGivenVnd,
        changeVnd,
        paidAt: at,
        receivedBy: oid(actor.userId)
      };

      const { shopPayments: existingShopPayments, tips: existingTips } = await buildExistingLedger(doc, payable, session);
      const nextShopPayments = [...existingShopPayments, newShopPayment];

      const newTip = input.tipVnd > 0
        ? {
          tipId: `tip:${paymentId}`,
          amountVnd: input.tipVnd,
          method: 'CASH',
          paidAt: at,
          receivedBy: oid(actor.userId),
          paymentId
        }
        : null;
      const nextTips = newTip ? [...existingTips, newTip] : existingTips;

      const nextDoc = { ...doc, shopPayments: nextShopPayments, tips: nextTips };
      const nextPayable = calculateGroomingPayable(nextDoc);
      const paymentSummary = buildPaymentSummaryField(doc, nextShopPayments, nextTips, newShopPayment);

      const isDebtStatus = ['NOT_PAID', 'HANDED_BACK_PAID'].includes(doc.status);
      const statusUpdate = isDebtStatus && nextPayable.remainingDueVnd === 0
        ? { status: 'HANDED_BACK_PAID', outstandingAmountVnd: 0 }
        : (isDebtStatus ? { outstandingAmountVnd: nextPayable.remainingDueVnd } : {});

      const changed = await col('groomingappointments').updateOne(
        { _id: doc._id, version: doc.version ?? 0 },
        {
          $set: {
            payment: paymentSummary,
            shopPayments: nextShopPayments,
            tips: nextTips,
            ...statusUpdate
          },
          $inc: { version: 1 }
        },
        { session }
      );
      if (!changed.matchedCount) fail('VERSION_CONFLICT', 'Grooming appointment changed', 409);

      // Cancel any stale PENDING VietQR intents for this appointment once cash is taken.
      await col('paymentintents').updateMany(
        { groomingAppointmentId: doc._id, kind: 'GROOMING_PAYMENT', state: 'PENDING' },
        { $set: { state: 'CANCELLED', cancelledAt: at, cancelReason: 'CASH_PAYMENT_RECORDED' }, $inc: { version: 1 } },
        { session }
      );

      await events.updateOne(
        { _id: `grooming-cash:${paymentId}` },
        {
          $setOnInsert: {
            _id: `grooming-cash:${paymentId}`,
            type: 'CASH_PAYMENT_RECORDED',
            bookingId: appointmentId,
            actorId: actor.userId,
            resourceId: paymentId,
            at
          }
        },
        { session, upsert: true }
      );

      const messageCode = paymentRecordedCode(isUnpaidDebt);
      const amountLabel = totalRequiredCash.toLocaleString('vi-VN');
      return {
        appointmentId: String(doc._id),
        paymentId,
        method: 'CASH',
        amountVnd: billAmountVnd,
        tipVnd: input.tipVnd,
        cashGivenVnd: input.cashGivenVnd,
        changeVnd,
        status: statusUpdate.status ?? doc.status,
        payable: nextPayable,
        version: (doc.version ?? 0) + 1,
        messageCode,
        message: messageCode === 'MSG209'
          ? `Đã ghi nhận thanh toán ${amountLabel} đ.`
          : `Đã ghi nhận thanh toán ${amountLabel} đ. Có thể trả thú.`
      };
    });
  }

  function vietQrUnavailable(status = 502) {
    fail('GROOMING_VIETQR_UNAVAILABLE', 'Không thể tạo hoặc huỷ mã VietQR lúc này. Vui lòng thử lại sau giây lát.', status, { messageCode: 'MSG32' });
  }

  function intentView(intent, version) {
    if (intent.state === 'PENDING' && intent.linkState === 'CREATING') {
      fail('COMMAND_PENDING', 'Mã VietQR đang được tạo, vui lòng thử lại sau giây lát.', 409);
    }
    if (intent.cancelReason === 'PROVIDER_LINK_FAILED') vietQrUnavailable();
    return {
      intentId: String(intent._id), orderCode: intent.providerReference,
      state: intent.state, linkState: intent.linkState ?? null,
      ...(version !== undefined ? { version } : {}),
      amountVnd: intent.amountVnd, billAmountVnd: intent.billAmountVnd, tipVnd: intent.tipVnd ?? 0,
      qrCode: intent.qrCode ?? null, checkoutUrl: intent.checkoutUrl ?? null,
      expiresAt: intent.expiresAt ?? null
    };
  }

  async function createVietQrPayment(actor, appointmentId, body, idempotencyKey) {
    const input = groomingVietQrPaymentInput(body);
    if (typeof idempotencyKey !== 'string' || !GROOMING_IDEMPOTENCY_KEY.test(idempotencyKey)) {
      fail('VALIDATION_FAILED', 'Idempotency key is required', 422);
    }
    // Reserve the bank reference durably before any provider side effect.
    const reserved = await unit.run(async session => {
      await authorizeStaff(actor, session);
      const doc = await loadDoc(appointmentId, session);
      const existing = await col('paymentintents').findOne({
        groomingAppointmentId: doc._id, kind: 'GROOMING_PAYMENT', idempotencyKey
      }, { session });
      if (existing) return { replay: intentView(existing, doc.version ?? 0) };
      assertVersion(doc, input.expectedVersion);
      const payable = calculateGroomingPayable(doc);
      if (!payable.valid) fail('GROOMING_PAYMENT_REVIEW_REQUIRED', 'Grooming payment figures need review', 409);
      const { billAmountVnd } = validatePaymentPreconditions(doc, payable, input);
      if (typeof payos?.createPaymentLink !== 'function') vietQrUnavailable(503);
      if (isFixtureKey(doc.fixtureKey) || await hasAnyFixtureAccount(connection, [doc.customerId, actor.userId], { session })) {
        fail(FIXTURE_PAYMENT_SIMULATED_CODE, 'Giao dịch mô phỏng không tạo mã VietQR PayOS thật.', 409);
      }
      const at = now();
      const guarded = await col('groomingappointments').updateOne(
        { _id: doc._id, version: doc.version ?? 0, status: doc.status },
        { $inc: { version: 1 } }, { session }
      );
      if (!guarded.matchedCount) fail('VERSION_CONFLICT', 'Grooming appointment changed', 409);
      await col('paymentintents').updateMany(
        { groomingAppointmentId: doc._id, kind: 'GROOMING_PAYMENT', state: 'PENDING' },
        { $set: { state: 'CANCELLED', cancelledAt: at, cancelReason: 'REPLACED_BY_NEW_QR' }, $inc: { version: 1 } },
        { session }
      );
      const intent = {
        _id: new Types.ObjectId(), kind: 'GROOMING_PAYMENT', groomingAppointmentId: doc._id,
        customerId: doc.customerId, staffId: oid(actor.userId), provider: 'PAYOS',
        providerReference: String(generateOrderCode(at.getTime())),
        amountVnd: billAmountVnd + input.tipVnd, billAmountVnd, tipVnd: input.tipVnd,
        currency: 'VND', state: 'PENDING', linkState: 'CREATING', linkRequestedAt: at,
        idempotencyKey, createdAt: at, expiresAt: new Date(at.getTime() + VIETQR_TTL_MS), version: 0
      };
      await col('paymentintents').insertOne(intent, { session });
      return { intent, appointmentVersion: (doc.version ?? 0) + 1, code: doc.code };
    });
    if (reserved.replay) return reserved.replay;
    const { intent, appointmentVersion, code } = reserved;
    const returnUrl = `${webOrigin.replace(/\/+$/, '')}/staff/grooming?code=${encodeURIComponent(code)}`;
    let providerLink;
    try {
      providerLink = await runPaymentLinkAttempt(intent, () => payos.createPaymentLink({
        orderCode: Number(intent.providerReference), amount: intent.amountVnd, description: code.slice(0, 9),
        returnUrl, cancelUrl: returnUrl, expiredAt: Math.floor(intent.expiresAt.getTime() / 1000)
      }));
    } catch {
      await col('paymentintents').updateOne(
        { _id: intent._id, state: 'PENDING', linkState: 'CREATING' },
        { $set: { state: 'CANCELLED', linkState: 'FAILED', cancelledAt: now(), cancelReason: 'PROVIDER_LINK_FAILED' }, $inc: { version: 1 } }
      );
      vietQrUnavailable();
    }
    const fields = {
      linkState: 'READY', paymentLinkId: providerLink.paymentLinkId ?? null,
      qrCode: providerLink.qrCode ?? null, checkoutUrl: providerLink.checkoutUrl ?? null
    };
    const ready = await col('paymentintents').updateOne(
      { _id: intent._id, state: 'PENDING', linkState: 'CREATING' },
      { $set: fields, $inc: { version: 1 } }
    );
    if (!ready.matchedCount) {
      try {
        if (typeof payos.cancelPaymentLink === 'function') {
          await payos.cancelPaymentLink(Number(intent.providerReference), 'Grooming collection no longer pending');
        }
      } catch (error) {
        console.warn('Grooming VietQR cleanup cancellation failed', { intentId: String(intent._id), code: error?.code ?? 'PROVIDER_UNAVAILABLE' });
      }
      fail('GROOMING_HAND_BACK_NOT_READY', 'Lịch hoặc khoản thu đã thay đổi trong lúc tạo mã VietQR.', 409);
    }
    return intentView({ ...intent, ...fields }, appointmentVersion);
  }

  async function cancelVietQrPayment(actor, appointmentId, body) {
    const input = groomingVietQrCancelInput(body);
    // Provider calls stay outside transactions. Recheck both aggregate versions
    // before committing against concurrent settlement, replacement or closing.
    const observed = await unit.run(async session => {
      await authorizeStaff(actor, session);
      const doc = await loadDoc(appointmentId, session);
      assertVersion(doc, input.expectedVersion);
      const intent = await col('paymentintents').findOne({
        groomingAppointmentId: doc._id, kind: 'GROOMING_PAYMENT', state: 'PENDING'
      }, { session, sort: { createdAt: -1, _id: -1 } });
      if (!intent) fail('GROOMING_HAND_BACK_NOT_READY', 'Không có mã VietQR đang chờ để huỷ.', 409);
      return { doc, intent };
    });
    const { doc, intent } = observed;
    const paid = () => fail('GROOMING_VIETQR_ALREADY_PAID', 'Khách đã thanh toán mã này. Bấm Kiểm tra thanh toán.', 409);
    const pendingCreation = () => fail('COMMAND_PENDING', 'Mã VietQR đang được tạo, vui lòng thử lại sau giây lát.', 409);
    const matches = remote => remote && String(remote.orderCode) === intent.providerReference
      && remote.amount === intent.amountVnd && (!intent.paymentLinkId || !remote.paymentLinkId || intent.paymentLinkId === remote.paymentLinkId);
    const isUnpublishedCreating = intent.linkState === 'CREATING'
      && intent.checkoutUrl === undefined && intent.paymentLinkId === undefined;
    if (isUnpublishedCreating && !canRecoverUnpublishedAttempt(intent, now())) pendingCreation();
    let absent = false, remote;
    try {
      if (typeof payos?.getPaymentLink !== 'function') vietQrUnavailable();
      remote = await payos.getPaymentLink(Number(intent.providerReference));
    } catch (error) {
      if (error?.code === 'PAYOS_LINK_NOT_FOUND' && isUnpublishedCreating) {
        if (canRecoverUnpublishedAttempt(intent, now())) absent = true;
        else pendingCreation();
      } else {
        vietQrUnavailable();
      }
    }
    if (!absent) {
      if (matches(remote) && (remote.providerStatus === 'PAID' || remote.amountPaid > 0)) paid();
      if (!matches(remote) || remote.amountPaid !== 0) vietQrUnavailable();
      if (remote.providerStatus === 'PENDING') {
        try {
          if (typeof payos?.cancelPaymentLink !== 'function') vietQrUnavailable();
          remote = await payos.cancelPaymentLink(Number(intent.providerReference), 'Grooming staff cancelled VietQR');
        } catch { vietQrUnavailable(); }
        if (matches(remote) && (remote.providerStatus === 'PAID' || remote.amountPaid > 0)) paid();
      }
      if (!matches(remote) || remote.amountPaid !== 0 || !['CANCELLED', 'EXPIRED'].includes(remote.providerStatus)) vietQrUnavailable();
    }
    return unit.run(async session => {
      await authorizeStaff(actor, session);
      const fresh = await loadDoc(appointmentId, session);
      assertVersion(fresh, input.expectedVersion);
      const changed = await col('paymentintents').updateOne(
        { _id: intent._id, state: 'PENDING', version: intent.version },
        { $set: { state: 'CANCELLED', cancelledAt: now(), cancelReason: 'STAFF_CANCELLED' }, $inc: { version: 1 } },
        { session }
      );
      if (!changed.matchedCount) fail('VERSION_CONFLICT', 'Mã VietQR đã thay đổi. Vui lòng kiểm tra thanh toán.', 409);
      const guarded = await col('groomingappointments').updateOne(
        { _id: doc._id, version: input.expectedVersion }, { $inc: { version: 1 } }, { session }
      );
      if (!guarded.matchedCount) fail('VERSION_CONFLICT', 'Grooming appointment changed', 409);
      return { appointmentId: String(doc._id), intentId: String(intent._id), state: 'CANCELLED', version: input.expectedVersion + 1 };
    });
  }

  function lateVietQrRefundReason(reason) {
    if (reason === 'APPOINTMENT_CLOSED') {
      return 'Lịch spa đã đóng trước khi tiền VietQR về. Kế toán hoàn đủ khoản đã nhận.';
    }
    if (reason === 'PROVIDER_LINK_FAILED') {
      return 'Tiền VietQR về cho lần tạo mã không thành công. Kế toán hoàn đủ khoản đã nhận.';
    }
    if (reason === 'STAFF_CANCELLED') {
      return 'Nhân viên đã huỷ mã VietQR trước khi tiền về. Kế toán hoàn đủ khoản đã nhận.';
    }
    if (reason === 'INTENT_CANCELLED_CASH_PAID' || reason === 'APPOINTMENT_ALREADY_PAID') {
      return 'Lịch spa đã thu tiền mặt. Kế toán hoàn đủ khoản VietQR đã nhận cho mã cũ.';
    }
    if (reason === 'INTENT_CANCELLED_REPLACED') {
      return 'Mã VietQR cũ đã được thay bằng mã mới. Kế toán hoàn đủ khoản VietQR đã nhận.';
    }
    if (reason === 'INTENT_ALREADY_PAID') {
      return 'Mã VietQR đã thanh toán trước đó. Kế toán hoàn đủ giao dịch VietQR nhận thêm.';
    }
    if (reason === 'INTENT_EXPIRED') {
      return 'Thanh toán VietQR đến sau hạn. Kế toán hoàn đủ khoản đã nhận.';
    }
    return 'Khoản VietQR nhận được không còn khớp với lịch spa. Kế toán hoàn đủ khoản đã nhận.';
  }

  function resolveReconciliationReason(intent, decision, payable, at, canReceivePayment) {
    if (intent.state === 'PAID') return 'INTENT_ALREADY_PAID';
    if (intent.state === 'CANCELLED') {
      if (intent.cancelReason === 'APPOINTMENT_CLOSED') return 'APPOINTMENT_CLOSED';
      if (['PROVIDER_LINK_FAILED', 'STAFF_CANCELLED'].includes(intent.cancelReason)) return intent.cancelReason;
      return intent.cancelReason === 'CASH_PAYMENT_RECORDED'
        ? 'INTENT_CANCELLED_CASH_PAID'
        : 'INTENT_CANCELLED_REPLACED';
    }
    if (!canReceivePayment) return 'APPOINTMENT_CLOSED';
    if (intent.state === 'EXPIRED' || (intent.expiresAt instanceof Date && at >= intent.expiresAt)) {
      return 'INTENT_EXPIRED';
    }
    if (payable.valid && payable.remainingDueVnd < intent.billAmountVnd) {
      return 'APPOINTMENT_ALREADY_PAID';
    }
    return decision.reason ?? 'INTENT_CHANGED_DURING_WEBHOOK';
  }

  // Called by mongo-payment-webhook.repository.js after PayOS signature verification for kind === 'GROOMING_PAYMENT'.
  // Idempotent on repeated webhooks (UC60-12), handles failed PayOS attempts with MSG32 (UC60-05), and records a
  // reconciliation payment + immediate outside-PWC accounting refund whenever verified money arrives on a cancelled,
  // expired, already-paid or mismatched VietQR intent without reviving the intent or altering appointment payment state.
  async function recordVietQrWebhook({ eventId, receipt, decision }) {
    const key = `payos:${eventId}`;
    const fingerprint = sha256(receipt);
    const at = new Date(receipt.receivedAt);
    const reference = typeof receipt.providerTransactionReference === 'string'
      ? receipt.providerTransactionReference.trim()
      : '';

    return retryDuplicate(async session => {
      if (await commands.exists({ _id: key }).session(session)) return { status: 'DUPLICATE' };

      const intentId = validId(decision.intentId) ? oid(decision.intentId) : null;
      const intent = intentId
        ? await col('paymentintents').findOne({ _id: intentId, kind: 'GROOMING_PAYMENT', provider: 'PAYOS' }, { session })
        : null;

      if (!intent) {
        const result = { status: 'RECONCILIATION_REQUIRED', reason: decision.reason ?? 'UNKNOWN_REFERENCE' };
        await commands.create([{ _id: key, fingerprint, result, createdAt: at }], { session });
        return result;
      }

      const failedAttempt = decision.type === 'MARK_FAILED'
        || (decision.type === 'RECONCILE' && decision.reason === 'PROVIDER_PAYMENT_NOT_SUCCESSFUL');

      if (failedAttempt) {
        if (intent.state === 'PENDING') {
          await col('paymentintents').updateOne(
            { _id: intent._id, version: intent.version, state: 'PENDING' },
            { $set: { state: 'FAILED', failedAt: at, failureCode: 'MSG32' }, $inc: { version: 1 } },
            { session }
          );
        }
        const result = decision.type === 'MARK_FAILED'
          ? { status: 'APPLIED', messageCode: 'MSG32' }
          : { status: 'RECONCILIATION_REQUIRED', reason: 'PROVIDER_PAYMENT_NOT_SUCCESSFUL' };
        await events.create([{
          _id: key, type: 'PaymentAttemptFailed', bookingId: null,
          resourceId: String(intent._id), actorId: null, at
        }], { session });
        await commands.create([{ _id: key, fingerprint, result, createdAt: at }], { session });
        return result;
      }

      // Same bank reference replaying an already-PAID intent is a harmless duplicate;
      // a DIFFERENT bank reference on an already-PAID intent is real money that MUST be reconciled & refunded.
      if (intent.state === 'PAID' && reference && intent.providerTransactionReference === reference) {
        const result = { status: 'DUPLICATE' };
        await commands.create([{ _id: key, fingerprint, result, createdAt: at }], { session });
        return result;
      }

      const appointmentIdStr = String(intent.groomingAppointmentId);
      const pairHash = reference ? digest([appointmentIdStr, reference]) : null;
      const transactionKey = pairHash ? `grooming-payos-late:${pairHash}` : null;
      const refundKey = pairHash ? `grooming-vietqr-refund:${pairHash}` : null;

      if (reference) {
        const existingOnAppointment = await col('groomingappointments').findOne(
          { _id: intent.groomingAppointmentId, 'shopPayments.providerTransactionReference': reference },
          { session, projection: { _id: 1 } }
        );
        const existingReconcilePayment = await col('payments').findOne(
          { groomingAppointmentId: intent.groomingAppointmentId, provider: 'PAYOS', providerTransactionReference: reference },
          { session, projection: { _id: 1 } }
        );
        const existingLateCommand = await commands.exists({ _id: transactionKey }).session(session);
        const existingRefund = await col('refunds').findOne({ _id: refundKey }, { session, projection: { _id: 1 } });
        if (existingOnAppointment || existingReconcilePayment || existingLateCommand || existingRefund) {
          const result = { status: 'DUPLICATE' };
          await commands.create([{ _id: key, fingerprint, result, createdAt: at }], { session });
          return result;
        }
      }

      const doc = await col('groomingappointments').findOne({ _id: intent.groomingAppointmentId }, { session });
      const payable = doc ? calculateGroomingPayable(doc) : { valid: false };
      const validMoneyReceipt = receipt.providerCode === '00'
        && receipt.currency === 'VND'
        && Number.isSafeInteger(receipt.amountVnd) && receipt.amountVnd > 0
        && Number.isFinite(+at)
        && Boolean(reference)
        && intent.providerReference === receipt.providerOrderCode
        && (!intent.paymentLinkId || !receipt.providerPaymentLinkId || intent.paymentLinkId === receipt.providerPaymentLinkId);

      const { isHandBackWindow, isUnpaidDebt } = paymentWindow(doc, payable);
      const canReceivePayment = (intent.billAmountVnd > 0
        ? isHandBackWindow || isUnpaidDebt
        : isHandBackWindow && payable.readyPetCount > 0)
        && (!(intent.tipVnd > 0) || canReceiveTip(doc, payable));
      const validPreconditions = decision.type === 'MARK_PAID'
        && validMoneyReceipt
        && doc && payable.valid
        && canReceivePayment
        && intent.state === 'PENDING'
        && intent.version === decision.expectedIntentVersion
        && intent.amountVnd === receipt.amountVnd
        && (!(intent.expiresAt instanceof Date) || at < intent.expiresAt)
        && payable.remainingDueVnd >= intent.billAmountVnd;

      if (!validPreconditions) {
        const reason = resolveReconciliationReason(intent, decision, payable, at, canReceivePayment);
        const result = { status: 'RECONCILIATION_REQUIRED', reason };

        if (validMoneyReceipt) {
          // Serialize against concurrent cash payment / QR replacement without changing intent.state.
          await lockIntent(intent, session);
          const paymentId = new Types.ObjectId();
          await col('payments').insertOne({
            _id: paymentId,
            bookingId: null,
            groomingAppointmentId: intent.groomingAppointmentId,
            appointmentCode: doc?.code ?? null,
            intentId: intent._id,
            provider: 'PAYOS',
            providerEventId: eventId,
            providerTransactionReference: reference,
            state: 'RECONCILIATION_REQUIRED',
            reconcileReason: reason,
            lateRefundId: refundKey,
            receiptMoney: { amountVnd: receipt.amountVnd, currency: 'VND' },
            receivedAt: at,
            verifiedAt: at,
            version: 0,
            storageContractVersion: 1
          }, { session });
          await col('refunds').insertOne({
            _id: refundKey,
            appointmentId: intent.groomingAppointmentId,
            groomingAppointmentId: intent.groomingAppointmentId,
            bookingId: null,
            paymentId,
            customerId: intent.customerId ?? doc?.customerId ?? null,
            sourceType: GROOMING_LATE_VIETQR_REFUND_SOURCE_TYPE,
            sourceRef: { type: 'PAYMENT_INTENT', id: String(intent._id) },
            kind: 'VIETQR_OVERPAYMENT',
            disposition: 'ACCOUNTING_REFUND',
            state: 'RECORDED',
            currency: 'VND',
            amountVnd: receipt.amountVnd,
            providerTransactionReference: reference,
            reason: lateVietQrRefundReason(reason),
            decidedBy: 'SYSTEM',
            recordedAt: at,
            version: 0
          }, { session });
          await events.create([{
            _id: key, type: 'PaymentReconciliationRequired', bookingId: null,
            resourceId: String(paymentId), actorId: null, at
          }], { session });
          await commands.create([
            { _id: transactionKey, fingerprint: pairHash, result, createdAt: at },
            { _id: key, fingerprint, result, createdAt: at }
          ], { session, ordered: true });
          await notifications.payment({ eventId: key, booking: null, reconciliation: true }, session);
          return result;
        }

        await events.create([{
          _id: key, type: 'PaymentReconciliationRequired', bookingId: null,
          resourceId: String(intent._id), actorId: null, at
        }], { session });
        await commands.create([{ _id: key, fingerprint, result, createdAt: at }], { session });
        return result;
      }

      const intentChanged = await col('paymentintents').updateOne(
        { _id: intent._id, version: intent.version, state: 'PENDING' },
        { $set: { state: 'PAID', paidAt: at, providerTransactionReference: reference }, $inc: { version: 1 } },
        { session }
      );
      if (!intentChanged.matchedCount) fail('VERSION_CONFLICT', 'Payment intent changed', 409);

      const paymentId = `vietqr:${intent.providerReference}`;
      const tipVnd = intent.tipVnd ?? 0;
      const newShopPayment = {
        paymentId,
        method: 'VIETQR',
        amountVnd: intent.billAmountVnd,
        tipVnd,
        paidAt: at,
        receivedBy: intent.staffId ?? null,
        payosOrderCode: intent.providerReference,
        providerTransactionReference: reference
      };

      const { shopPayments: existingShopPayments, tips: existingTips } = await buildExistingLedger(doc, payable, session);
      const nextShopPayments = [...existingShopPayments, newShopPayment];

      const newTip = tipVnd > 0
        ? {
          tipId: `tip:${paymentId}`,
          ...(intent.tipSitterId ? { sitterId: intent.tipSitterId } : {}),
          amountVnd: tipVnd,
          method: 'VIETQR',
          paidAt: at,
          receivedBy: intent.staffId ?? null,
          paymentId
        }
        : null;
      const nextTips = newTip ? [...existingTips, newTip] : existingTips;

      const nextDoc = { ...doc, shopPayments: nextShopPayments, tips: nextTips };
      const nextPayable = calculateGroomingPayable(nextDoc);
      const paymentSummary = buildPaymentSummaryField(doc, nextShopPayments, nextTips, newShopPayment);

      const isDebtStatus = ['NOT_PAID', 'HANDED_BACK_PAID'].includes(doc.status);
      const statusUpdate = isDebtStatus && nextPayable.remainingDueVnd === 0
        ? { status: 'HANDED_BACK_PAID', outstandingAmountVnd: 0 }
        : (isDebtStatus ? { outstandingAmountVnd: nextPayable.remainingDueVnd } : {});

      const appChanged = await col('groomingappointments').updateOne(
        { _id: doc._id, version: doc.version ?? 0 },
        {
          $set: {
            payment: paymentSummary,
            shopPayments: nextShopPayments,
            tips: nextTips,
            ...statusUpdate
          },
          $inc: { version: 1 }
        },
        { session }
      );
      if (!appChanged.matchedCount) fail('VERSION_CONFLICT', 'Grooming appointment changed', 409);

      const result = { status: 'APPLIED', messageCode: paymentRecordedCode(isUnpaidDebt) };
      await events.create([{
        _id: key, type: 'PaymentVerified', bookingId: null,
        resourceId: String(doc._id), actorId: null, at
      }], { session });
      await commands.create([{ _id: key, fingerprint, result, createdAt: at }], { session });
      return result;
    });
  }

  async function markPetHandedBack(actor, appointmentId, petId, body) {
    const input = groomingPetHandBackInput(body);
    if (!validId(petId)) fail('VALIDATION_FAILED', 'Invalid grooming pet ID', 422);
    return unit.run(async session => {
      await authorizeStaff(actor, session);
      const doc = await loadDoc(appointmentId, session);
      assertVersion(doc, input.expectedVersion);
      if (doc.status !== 'CHECKED_IN' || !areAllPetsFinished(doc)) {
        fail('GROOMING_HAND_BACK_NOT_READY', 'Chỉ đánh dấu trả thú khi mọi bé trong lịch đã kết thúc.', 409);
      }
      const index = (doc.pets ?? []).findIndex(pet => String(pet._id) === petId);
      if (index < 0) fail('RESOURCE_NOT_FOUND', 'Pet not found in this appointment', 404);
      const at = now();
      const changed = await col('groomingappointments').updateOne(
        { _id: doc._id, status: 'CHECKED_IN', version: doc.version ?? 0 },
        {
          $set: {
            [`pets.${index}.handedBack`]: input.handedBack,
            [`pets.${index}.handedBackAt`]: input.handedBack ? at : null
          },
          $inc: { version: 1 }
        },
        { session }
      );
      if (!changed.matchedCount) fail('VERSION_CONFLICT', 'Grooming appointment changed', 409);
      return {
        appointmentId: String(doc._id),
        petId,
        handedBack: input.handedBack,
        handedBackAt: input.handedBack ? at.toISOString() : null,
        version: (doc.version ?? 0) + 1
      };
    });
  }

  function resolveHandedBackFlags(doc, handedBackPetIds, at) {
    const extraSet = handedBackPetIds ? new Set(handedBackPetIds) : null;
    const setFields = {};
    let allHandedBack = true;
    for (let i = 0; i < (doc.pets ?? []).length; i++) {
      const pet = doc.pets[i];
      const willBeHandedBack = Boolean(pet.handedBack) || Boolean(extraSet?.has(String(pet._id)));
      if (!willBeHandedBack) allHandedBack = false;
      if (!pet.handedBack && extraSet?.has(String(pet._id))) {
        setFields[`pets.${i}.handedBack`] = true;
        setFields[`pets.${i}.handedBackAt`] = at;
      }
    }
    return { allHandedBack, setFields };
  }

  async function cancelPendingVietQrOnClose(doc, at, session) {
    await col('paymentintents').updateMany(
      { groomingAppointmentId: doc._id, kind: 'GROOMING_PAYMENT', state: 'PENDING' },
      { $set: { state: 'CANCELLED', cancelledAt: at, cancelReason: 'APPOINTMENT_CLOSED' }, $inc: { version: 1 } },
      { session }
    );
  }

  async function completeHandBack(actor, appointmentId, body) {
    const input = groomingCompleteHandBackInput(body);
    return unit.run(async session => {
      await authorizeStaff(actor, session);
      const doc = await loadDoc(appointmentId, session);
      assertVersion(doc, input.expectedVersion);
      if (doc.status !== 'CHECKED_IN' || !areAllPetsFinished(doc)) {
        fail('GROOMING_HAND_BACK_NOT_READY', 'Chỉ đóng lịch khi tất cả thú cưng đã hoàn tất.', 409);
      }
      const payable = calculateGroomingPayable(doc);
      if (!payable.valid) fail('GROOMING_PAYMENT_REVIEW_REQUIRED', 'Grooming payment figures need review', 409);

      const at = now();
      const { allHandedBack, setFields } = resolveHandedBackFlags(doc, input.handedBackPetIds, at);
      if (!allHandedBack) {
        fail('GROOMING_PETS_NOT_HANDED_BACK', 'Vui lòng đánh dấu đã trả đủ tất cả thú cưng trước khi đóng lịch.', 409);
      }
      if (payable.remainingDueVnd > 0) {
        fail('GROOMING_PAYMENT_REQUIRED', 'Lịch hẹn vẫn còn tiền chưa thu. Vui lòng thu đủ hoặc chọn Trả thú, ghi nợ.', 409);
      }

      const nextStatus = payable.readyPetCount === 0 ? 'CLOSED_NO_CHARGE' : 'HANDED_BACK_PAID';
      await cancelPendingVietQrOnClose(doc, at, session);
      const changed = await col('groomingappointments').updateOne(
        { _id: doc._id, status: 'CHECKED_IN', version: doc.version ?? 0 },
        {
          $set: {
            ...setFields,
            status: nextStatus,
            handedBackAt: at,
            closedAt: at,
            outstandingAmountVnd: 0
          },
          $inc: { version: 1 }
        },
        { session }
      );
      if (!changed.matchedCount) fail('VERSION_CONFLICT', 'Grooming appointment changed', 409);

      return {
        appointmentId: String(doc._id),
        status: nextStatus,
        handedBackAt: at.toISOString(),
        closedAt: at.toISOString(),
        payable,
        version: (doc.version ?? 0) + 1,
        messageCode: 'MSG140',
        message: 'Đã trả thú và đóng lịch hẹn.'
      };
    });
  }

  async function handBackUnpaid(actor, appointmentId, body) {
    const input = groomingHandBackUnpaidInput(body);
    return unit.run(async session => {
      await authorizeStaff(actor, session);
      const doc = await loadDoc(appointmentId, session);
      assertVersion(doc, input.expectedVersion);
      if (doc.status !== 'CHECKED_IN' || !areAllPetsFinished(doc)) {
        fail('GROOMING_HAND_BACK_NOT_READY', 'Chỉ ghi nợ khi tất cả thú cưng đã kết thúc.', 409);
      }
      const payable = calculateGroomingPayable(doc);
      if (!payable.valid) fail('GROOMING_PAYMENT_REVIEW_REQUIRED', 'Grooming payment figures need review', 409);
      if (payable.remainingDueVnd <= 0) {
        fail('GROOMING_NO_OUTSTANDING_BALANCE', 'Lịch hẹn không còn số tiền cần ghi nợ.', 409);
      }

      const at = now();
      const { allHandedBack, setFields } = resolveHandedBackFlags(doc, input.handedBackPetIds, at);
      if (!allHandedBack) {
        fail('GROOMING_PETS_NOT_HANDED_BACK', 'Vui lòng đánh dấu đã trả đủ tất cả thú cưng trước khi ghi nợ.', 409);
      }

      await cancelPendingVietQrOnClose(doc, at, session);
      const changed = await col('groomingappointments').updateOne(
        { _id: doc._id, status: 'CHECKED_IN', version: doc.version ?? 0 },
        {
          $set: {
            ...setFields,
            status: 'NOT_PAID',
            handedBackAt: at,
            closedAt: at,
            unpaidReason: input.reason,
            outstandingAmountVnd: payable.remainingDueVnd
          },
          $inc: { version: 1 }
        },
        { session }
      );
      if (!changed.matchedCount) fail('VERSION_CONFLICT', 'Grooming appointment changed', 409);

      return {
        appointmentId: String(doc._id),
        status: 'NOT_PAID',
        handedBackAt: at.toISOString(),
        unpaidReason: input.reason,
        outstandingAmountVnd: payable.remainingDueVnd,
        payable,
        version: (doc.version ?? 0) + 1,
        messageCode: 'MSG161',
        message: 'Đã trả thú và ghi nhận lịch ở trạng thái Chưa trả. Khách tạm không đặt được lịch mới cho đến khi thanh toán đủ.'
      };
    });
  }

  async function markDelivered(actor, appointmentId, body) {
    const input = groomingDeliveredInput(body);
    return unit.run(async session => {
      await authorizeStaff(actor, session);
      const doc = await loadDoc(appointmentId, session);
      assertVersion(doc, input.expectedVersion);
      if (!doc.pickup) fail('GROOMING_NO_PICKUP', 'Lịch hẹn này không sử dụng dịch vụ đón và trả tận nhà.', 409);
      if (doc.pickup.deliveredAt) fail('GROOMING_ALREADY_DELIVERED', 'Lịch hẹn này đã được xác nhận trả tận nhà.', 409);

      const isHandBackWindow = doc.status === 'CHECKED_IN' && areAllPetsFinished(doc);
      if (!isHandBackWindow && !['HANDED_BACK_PAID', 'NOT_PAID', 'CLOSED_NO_CHARGE'].includes(doc.status)) {
        fail('GROOMING_HAND_BACK_NOT_READY', 'Chỉ xác nhận đã trả tận nhà khi mọi bé đã hoàn tất.', 409);
      }

      const at = now();
      const petNames = (doc.pets ?? []).map(pet => pet.petSnapshot?.name).filter(Boolean).join(', ') || 'Thú cưng';
      const changed = await col('groomingappointments').updateOne(
        { _id: doc._id, version: doc.version ?? 0, 'pickup.deliveredAt': { $exists: false } },
        {
          $set: {
            'pickup.deliveredAt': at,
            'pickup.deliveredBy': oid(actor.userId)
          },
          $inc: { version: 1 }
        },
        { session }
      );
      if (!changed.matchedCount) fail('VERSION_CONFLICT', 'Grooming appointment changed', 409);

      return {
        appointmentId: String(doc._id),
        petNames,
        deliveredAt: at.toISOString(),
        version: (doc.version ?? 0) + 1,
        messageCode: 'MSG175',
        message: `${petNames} đã được trả về nhà.`
      };
    });
  }

  return {
    getSummary,
    recordCashPayment,
    createVietQrPayment,
    cancelVietQrPayment,
    recordVietQrWebhook,
    markPetHandedBack,
    completeHandBack,
    handBackUnpaid,
    markDelivered
  };
}
