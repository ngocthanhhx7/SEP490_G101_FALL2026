import { createHash } from 'node:crypto';
import { createDomainNotifications } from '../notifications/domain-notifications.service.js';
import { paginate } from '../pagination.service.js';
import { createServiceAreaCatalog } from '../service-area-catalog.service.js';
import { productSalesModels } from '../../models/product.model.js';
import { createProductPricingEligibility } from './product-pricing-eligibility.service.js';
import { petCareModels } from '../../models/pet-care.model.js';
import { COUNTER_CHANNEL } from '../../constants/counter-sale-fields.js';
import {
  DEFAULT_PRODUCT_PAYMENT_DEADLINE_HOURS, PRODUCT_DELIVERY_AUTO_CONFIRM_MS
} from '../../constants/product-fields.js';
import { createProductOrderCodeService } from './product-order-code.service.js';
import { parsePlaceOrder, parseIdempotencyKey, parseCustomerOrderQuery, parseCancelOrder, parseObjectId } from '../../validators/product-order.validator.js';
import { parseNoBody } from '../../validators/product-order-management.validator.js';
import { createUnitOfWork } from '../unit-of-work.service.js';
import { createDeliveryCompletion, createOrderTransition, productOrderRefundChanges } from './product-order-transition.js';
import { priceProductOrder, ProductOrderAmountError, sellableQuantity } from './product-order-pricing.js';
import { checkProductPayment, requireUnpaidProductOutcome } from './product-order-payment.service.js';
import { computeOrderLineRatingState } from './product-rating.service.js';
import { PRODUCT_RATING_ELIGIBLE_ORDER_STATUSES } from '../../constants/product-rating-fields.js';
import { productSalesErrors, requireCustomer } from './product-sales-errors.js';

const HOUR_MS = 3_600_000;
const providerRefs = (order) => order?.payment?.providerReferences ?? [];
const sameProviderReferences = (a, b) => {
  const left = providerRefs(a), right = providerRefs(b);
  return left.length === right.length && left.every((ref, index) => ref === right[index]);
};

export function toOrderView(doc) {
  return {
    id: String(doc._id),
    code: doc.code,
    createdAt: doc.createdAt,
    receiveMethod: doc.receiveMethod,
    paymentMethod: doc.paymentMethod,
    paid: doc.paid,
    // Prepaid orders only: when the payment is due and, once paid, when it was recorded.
    paymentDeadlineAt: doc.paymentDeadlineAt ?? null,
    paidAt: doc.payment?.paidAt ?? null,
    status: doc.status,
    cancelledAt: doc.cancelledAt ?? null,
    cancelledBy: doc.cancelledBy ?? null,
    version: doc.version ?? 0,
    trackingCode: doc.trackingCode ?? null,
    handedToCarrierAt: doc.handedToCarrierAt ?? null,
    autoDeliverAt: doc.receiveMethod === 'DELIVERY' && doc.status === 'HANDED_TO_CARRIER' && doc.handedToCarrierAt
      ? new Date(new Date(doc.handedToCarrierAt).getTime() + PRODUCT_DELIVERY_AUTO_CONFIRM_MS)
      : null,
    deliveredAt: doc.deliveredAt ?? null,
    deliveredBy: doc.deliveredBy ?? null,
    deliveryAddress: doc.deliveryAddress
      ? { label: doc.deliveryAddress.label, location: doc.deliveryAddress.location, areaCode: doc.deliveryAddress.areaCode }
      : null,
    lines: doc.lines.map((line) => ({
      productId: String(line.productId),
      productCode: line.productCode,
      productName: line.productName,
      quantity: line.quantity,
      unitPrice: line.sellingPriceWhenOrdered,
      unitDiscount: line.unitDiscount ?? 0,
      lineTotal: line.sellingPriceWhenOrdered * line.quantity
    })),
    subtotal: doc.subtotal,
    tierDiscount: doc.tierDiscount ?? 0,
    tierCode: doc.tierCode ?? null,
    tierPolicyVersion: doc.tierPolicyVersion ?? null,
    shippingFee: doc.shippingFee,
    total: doc.total
  };
}

const fingerprintOf = (customerId, input) =>
  createHash('sha256').update(JSON.stringify([customerId, input.receiveMethod, input.paymentMethod, input.addressId ?? null])).digest('hex');

export function createProductOrderService({
  connection, areaCatalog = createServiceAreaCatalog(connection), eligibility = createProductPricingEligibility({ connection }),
  clock = Date.now, paymentDeadlineHours = DEFAULT_PRODUCT_PAYMENT_DEADLINE_HOURS, payments = null
}) {
  const { Product, ProductCart, ProductOrder, ProductRating } = productSalesModels(connection);
  const { CustomerAddress } = petCareModels(connection);
  const unitOfWork = createUnitOfWork(connection);
  const notifications = createDomainNotifications({ connection, clock });
  const updateOrder = createOrderTransition({ connection, Product, ProductOrder, clock });
  const completeDelivery = createDeliveryCompletion({ updateOrder, clock });
  const { nextCode: nextOrderCode } = createProductOrderCodeService({ connection });

  async function hydrateCustomerOrders(docs) {
    if (!docs.length) return [];
    const eligibleOrderIds = docs
      .filter((doc) => doc.channel !== COUNTER_CHANNEL && PRODUCT_RATING_ELIGIBLE_ORDER_STATUSES.includes(doc.status) && doc.deliveredAt)
      .map((doc) => doc._id);
    const productIds = [...new Set(docs.flatMap((doc) => (doc.lines ?? []).map((line) => String(line.productId))))];

    const [ratings, products] = await Promise.all([
      eligibleOrderIds.length && ProductRating && typeof ProductRating.find === 'function'
        ? ProductRating.find({ orderId: { $in: eligibleOrderIds } }).select('orderId productId').lean()
        : Promise.resolve([]),
      productIds.length && Product && typeof Product.find === 'function'
        ? Product.find({ _id: { $in: productIds } }).select('photos').lean()
        : Promise.resolve([])
    ]);

    const ratedByOrder = new Map();
    for (const row of ratings) {
      const key = String(row.orderId).toLowerCase();
      if (!ratedByOrder.has(key)) ratedByOrder.set(key, new Set());
      ratedByOrder.get(key).add(String(row.productId).toLowerCase());
    }
    const photoByProduct = new Map(products.map((row) => [String(row._id).toLowerCase(), row.photos?.[0] ?? null]));
    const nowMs = clock();

    return docs.map((doc) => {
      const view = toOrderView(doc);
      const lineRatingState = computeOrderLineRatingState(doc, ratedByOrder.get(String(doc._id).toLowerCase()) ?? new Set(), nowMs);
      return {
        ...view,
        lines: view.lines.map((line) => ({
          ...line,
          productPhoto: photoByProduct.get(line.productId.toLowerCase()) ?? null,
          ...lineRatingState(line.productId)
        }))
      };
    });
  }

  async function hydrateCustomerOrder(doc) {
    const [view] = await hydrateCustomerOrders([doc]);
    return view;
  }

  async function replay(customerId, key, fingerprint) {
    const existing = await ProductOrder.findOne({ customerId, idempotencyKey: key, channel: { $ne: COUNTER_CHANNEL } }).lean();
    if (!existing) return null;
    if (existing.requestFingerprint !== fingerprint) throw productSalesErrors.idempotencyConflict();
    return hydrateCustomerOrder(existing);
  }

  async function loadDeliveryAddress(customerId, addressId, session = null) {
    const address = await CustomerAddress.findOne({ _id: addressId, ownerId: customerId, state: 'ACTIVE', profileHidden: { $ne: true } })
      .select('label areaCode +location').session(session).lean();
    if (!address) throw productSalesErrors.addressNotFound();
    try {
      await areaCatalog.assertOpen(address.areaCode, session);
    } catch (error) {
      if (error.code === 'WORK_AREA_CLOSED') throw productSalesErrors.outsideServiceArea();
      throw error;
    }
    return { addressId: address._id, label: address.label, location: address.location, areaCode: address.areaCode };
  }

  // Check-and-hold in one conditional update: two concurrent orders can never reserve more than is sellable (GBR-35).
  async function holdLine(line, session) {
    const held = await Product.findOneAndUpdate(
      { _id: line.productId, visible: true, deletedAt: null,
        $expr: { $gte: [{ $subtract: ['$stockOnHand', '$quantityHeld'] }, line.quantity] } },
      { $inc: { quantityHeld: line.quantity, version: 1 } },
      { returnDocument: 'after', session });
    if (held) return held;
    const current = await Product.findById(line.productId).session(session).lean();
    if (!current || !current.visible) throw productSalesErrors.unavailable(String(line.productId));
    const available = sellableQuantity(current);
    throw available <= 0
      ? productSalesErrors.outOfStock(String(line.productId))
      : productSalesErrors.exceedsAvailable(String(line.productId), available);
  }

  return Object.freeze({
    async place(actor, body, idempotencyKey) {
      const customerId = requireCustomer(actor);
      const key = parseIdempotencyKey(idempotencyKey);
      const input = parsePlaceOrder(body);
      const fingerprint = fingerprintOf(customerId, input);
      const replayed = await replay(customerId, key, fingerprint);
      if (replayed) return replayed;

      // Fail before allocating an order code, so an empty cart never leaves a gap in DH- numbers.
      if (!(await ProductCart.exists({ customerId, 'lines.0': { $exists: true } }))) {
        const winner = await replay(customerId, key, fingerprint);
        if (winner) return winner;
        throw productSalesErrors.cartEmpty();
      }
      const delivery = input.receiveMethod === 'DELIVERY';
      try {
        if (delivery) await loadDeliveryAddress(customerId, input.addressId);
        const code = await nextOrderCode();
        const order = await unitOfWork.run(async (session) => {
          const committed = await ProductOrder.findOne({ customerId, idempotencyKey: key, channel: { $ne: COUNTER_CHANNEL } }).session(session).lean();
          if (committed) {
            if (committed.requestFingerprint !== fingerprint) throw productSalesErrors.idempotencyConflict();
            return committed;
          }
          const cart = await ProductCart.findOne({ customerId }).session(session).lean();
          if (!cart || cart.lines.length === 0) throw productSalesErrors.cartEmpty();
          // Serialize the final coverage check with an Admin changing the area.
          const deliveryAddress = delivery ? await loadDeliveryAddress(customerId, input.addressId, session) : undefined;
          const pricing = await eligibility.read(customerId, { session });
          // Over the refusal limit only payment in advance is offered (GBR-36); the order itself is still welcome.
          if (pricing.prepaidOnly && input.paymentMethod !== 'PREPAID') throw productSalesErrors.prepayRequired();
          const lines = [];
          // Stable order avoids lock-order surprises between concurrent carts.
          for (const line of [...cart.lines].sort((a, b) => String(a.productId).localeCompare(String(b.productId)))) {
            const product = await holdLine(line, session);
            lines.push({ productId: product._id, productCode: product.code, productName: product.name,
              quantity: line.quantity, sellingPriceWhenOrdered: product.sellingPrice });
          }
          const totals = priceProductOrder({ receiveMethod: input.receiveMethod, discountBps: pricing.discountBps,
            lines: lines.map((line) => ({ unitPrice: line.sellingPriceWhenOrdered, quantity: line.quantity })) });
          const [created] = await ProductOrder.create([{
            code, customerId, receiveMethod: input.receiveMethod, paymentMethod: input.paymentMethod,
            lines: lines.map((line, index) => ({ ...line, unitDiscount: totals.unitDiscounts[index] })),
            ...(deliveryAddress ? { deliveryAddress } : {}), subtotal: totals.subtotal, shippingFee: totals.shippingFee,
            tierDiscount: totals.tierDiscount, tierCode: pricing.tierCode, tierPolicyVersion: pricing.tierPolicyVersion,
            total: totals.total, paid: false, status: 'PLACED', idempotencyKey: key, requestFingerprint: fingerprint,
            // The payment deadline counts from the time of ordering (GBR-36).
            ...(input.paymentMethod === 'PREPAID'
              ? { paymentDeadlineAt: new Date(clock() + paymentDeadlineHours * HOUR_MS), payment: { providerReferences: [], receipts: [] } } : {})
          }], { session });
          await notifications.productOrder({ order: created, placed: true }, session);
          await ProductCart.updateOne({ customerId }, { $set: { lines: [] }, $inc: { version: 1 } }, { session });
          return created.toObject();
        });
        return hydrateCustomerOrder(order);
      } catch (error) {
        if (error instanceof ProductOrderAmountError) throw productSalesErrors.amountOutOfRange();
        // A concurrent request with the same key committed first: return that order instead of failing.
        if (error?.code === 11000 || error?.code === 'CART_EMPTY' || error?.code === 'PRODUCT_ORDER_PREPAY_REQUIRED'
          || error?.code === 'ADDRESS_OUT_OF_SERVICE_AREA') {
          const winner = await replay(customerId, key, fingerprint);
          if (winner) return winner;
        }
        throw error;
      }
    },
    async list(actor, query) {
      const customerId = requireCustomer(actor);
      const { page, limit, search, date, status } = parseCustomerOrderQuery(query);
      const filter = { customerId, channel: { $ne: COUNTER_CHANNEL } };
      if (search) {
        const pattern = new RegExp(RegExp.escape(search), 'i');
        filter.$or = [{ code: pattern }, { 'lines.productName': pattern }];
      }
      if (status) filter.status = status;
      if (date) {
        const start = new Date(date + 'T00:00:00+07:00');
        filter.createdAt = { $gte: start, $lt: new Date(start.getTime() + 24 * HOUR_MS) };
      }
      const result = await paginate(ProductOrder, { filter, sort: { createdAt: -1, _id: -1 }, page, limit });
      return { ...result, items: await hydrateCustomerOrders(result.items) };
    },
    // Customers see only their own orders (GBR-02); another customer's id is indistinguishable from a missing one.
    async read(actor, orderId) {
      const customerId = requireCustomer(actor);
      const doc = await ProductOrder.findOne({ _id: parseObjectId(orderId, 'orderId'), customerId, channel: { $ne: COUNTER_CHANNEL } }).lean();
      if (!doc) throw productSalesErrors.notFound();
      const [view] = await hydrateCustomerOrders([doc]);
      return view;
    },
    // Customer cancels own order while still PLACED (UC-63, GBR-36, GBR-37, MSG154-MSG156).
    // Releases the hold and records any refund obligation in the same transaction.
    async cancel(actor, orderId, body, idempotencyKey) {
      const customerId = requireCustomer(actor);
      const id = parseObjectId(orderId, 'orderId');
      const input = parseCancelOrder(body);
      const key = idempotencyKey ? parseIdempotencyKey(idempotencyKey) : null;

      const current = await ProductOrder.findOne({ _id: id, channel: { $ne: COUNTER_CHANNEL } }).lean();
      if (!current) throw productSalesErrors.notFound();
      if (String(current.customerId) !== customerId) throw productSalesErrors.forbidden();
      if (key && current.status === 'CANCELLED' && current.cancelIdempotencyKey === key) return hydrateCustomerOrder(current);
      if (current.status !== 'PLACED') throw productSalesErrors.orderNotCancellable(current.status);
      if (input.expectedVersion !== undefined && current.version !== input.expectedVersion) {
        throw productSalesErrors.versionConflict('order');
      }

      // Always verify unpaid orders with payOS when a payment link exists (matches Sale Staff cancel):
      // missing/failing payOS throws 503 and RECONCILE throws 409; PAID reloads the settled order before cancelling with full refund (GBR-37).
      let checked = current;
      if (!current.paid) {
        const outcome = await checkProductPayment(current, payments);
        if (outcome === 'PAID') {
          const settled = await ProductOrder.findOne({ _id: id, customerId, channel: { $ne: COUNTER_CHANNEL } }).lean();
          if (!settled || !settled.paid) throw productSalesErrors.orderStateConflict(settled?.status ?? current.status);
          if (settled.status !== 'PLACED') throw productSalesErrors.orderNotCancellable(settled.status);
          checked = settled;
        } else {
          requireUnpaidProductOutcome(outcome);
        }
      }

      const cancelled = await unitOfWork.run(async (session) => {
        const order = await ProductOrder.findOne({ _id: id, customerId, channel: { $ne: COUNTER_CHANNEL } }).session(session).lean();
        if (!order) throw productSalesErrors.notFound();
        if (key && order.status === 'CANCELLED' && order.cancelIdempotencyKey === key) return order;
        if (order.status !== 'PLACED') throw productSalesErrors.orderNotCancellable(order.status);
        if (order.version !== checked.version || order.paid !== checked.paid || !sameProviderReferences(order, checked)) {
          throw productSalesErrors.versionConflict('order');
        }
        const now = new Date(clock());
        const updated = await ProductOrder.findOneAndUpdate(
          {
            _id: id,
            customerId,
            channel: { $ne: COUNTER_CHANNEL },
            status: 'PLACED',
            version: checked.version,
            paid: checked.paid
          },
          {
            $set: {
              status: 'CANCELLED',
              cancelledAt: now,
              cancelledBy: 'CUSTOMER',
              ...(key ? { cancelIdempotencyKey: key } : {}),
              ...productOrderRefundChanges(order)
            },
            $inc: { version: 1 }
          },
          { returnDocument: 'after', session }
        ).lean();
        if (!updated) {
          const latest = await ProductOrder.findOne({ _id: id, customerId, channel: { $ne: COUNTER_CHANNEL } }).session(session).lean();
          if (key && latest?.status === 'CANCELLED' && latest.cancelIdempotencyKey === key) return latest;
          if (latest?.status && latest.status !== 'PLACED') throw productSalesErrors.orderNotCancellable(latest.status);
          throw productSalesErrors.versionConflict('order');
        }
        for (const line of [...order.lines].sort((a, b) => String(a.productId).localeCompare(String(b.productId)))) {
          const applied = await Product.updateOne(
            { _id: line.productId, quantityHeld: { $gte: line.quantity } },
            { $inc: { quantityHeld: -line.quantity, version: 1 } },
            { session }
          );
          if (applied.modifiedCount !== 1) throw productSalesErrors.orderStockMismatch(String(id));
        }
        await notifications.productOrder({ order: updated, previous: order }, session);
        return updated;
      });
      return hydrateCustomerOrder(cancelled);
    },
    // Customer confirms receiving a delivery order (GBR-36): HANDED_TO_CARRIER -> DELIVERED.
    // Re-confirming an already Delivered order is idempotent and changes nothing.
    async confirmReceived(actor, orderId, body) {
      const customerId = requireCustomer(actor);
      const id = parseObjectId(orderId, 'orderId');
      parseNoBody(body);
      const existing = await ProductOrder.findOne({ _id: id, channel: { $ne: COUNTER_CHANNEL } }).lean();
      if (!existing) throw productSalesErrors.notFound();
      if (String(existing.customerId) !== customerId) throw productSalesErrors.forbidden();
      if (existing.receiveMethod === 'DELIVERY' && existing.status === 'DELIVERED') {
        const [view] = await hydrateCustomerOrders([existing]);
        return view;
      }
      try {
        const [view] = await hydrateCustomerOrders([await completeDelivery(id, { deliveredBy: 'CUSTOMER', filter: { customerId } })]);
        return view;
      } catch (error) {
        if (error?.code === 'ORDER_STATE_CONFLICT') {
          const latest = await ProductOrder.findOne({ _id: id, customerId, channel: { $ne: COUNTER_CHANNEL } }).lean();
          if (latest?.receiveMethod === 'DELIVERY' && latest.status === 'DELIVERED') {
            const [view] = await hydrateCustomerOrders([latest]);
            return view;
          }
        }
        throw error;
      }
    }
  });
}
