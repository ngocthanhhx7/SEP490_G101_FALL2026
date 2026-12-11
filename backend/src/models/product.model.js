import { oid, integer, registerModels, sub } from './model-definitions.js';
import { CUSTOMER_TIERS } from './customer-tier.model.js';
import {
  PRODUCT_CATEGORIES,
  PRODUCT_PET_TYPES,
  PRODUCT_RECEIVE_METHODS,
  PRODUCT_PAYMENT_METHODS,
  PRODUCT_ORDER_STATUSES,
  PRODUCT_DELIVERED_BY,
  PRODUCT_RETURN_REASONS,
  PRODUCT_RETURN_LIMITS,
  PRODUCT_REFUSAL_REASONS,
  PRODUCT_PAYMENT_LIMITS,
  PRODUCT_PAYMENT_LINK_STATES,
  PRODUCT_PAYMENT_RECEIPT_STATES
} from '../constants/product-fields.js';
import { SUPPLIER_STATUSES, SUPPLIER_LIMITS } from '../constants/supplier-fields.js';
import { COUNTER_CHANNEL, COUNTER_RECEIVE_METHOD, COUNTER_PAYMENT_METHODS, COUNTER_ORDER_STATUSES } from '../constants/counter-sale-fields.js';
import { GOODS_RECEIPT_LIMITS } from '../constants/goods-receipt-fields.js';
import { STOCK_ADJUSTMENT_TYPES, STOCK_ADJUSTMENT_REASONS, STOCK_ADJUSTMENT_LIMITS } from '../constants/stock-adjustment-fields.js';
import {
  FAULTY_CLAIM_DECISIONS,
  FAULTY_CLAIM_LIMITS,
  FAULTY_CLAIM_PROBLEM_TYPES,
  FAULTY_CLAIM_STATUSES
} from '../constants/faulty-product-claim-fields.js';
import { PRODUCT_RATING_LIMITS, PRODUCT_RATING_STATUSES } from '../constants/product-rating-fields.js';

const cartLine = sub({
  productId: { type: oid, required: true },
  quantity: { ...integer(1), required: true }
});
const orderLine = sub({
  productId: { type: oid, required: true },
  productCode: { type: String, required: true, maxlength: 20 },
  productName: { type: String, required: true, maxlength: 200 },
  quantity: { ...integer(1), required: true },
  // Price at the moment of ordering; later price changes never touch placed orders (GBR-35).
  sellingPriceWhenOrdered: { ...integer(), required: true },
  unitDiscount: { ...integer(), default: 0 },
  // Set when a returned order is confirmed: how many of this line go back on sale (0 to quantity).
  resellableQuantity: { ...integer() }
});
// One product of a goods receipt. The code and name are copied when the receipt is saved, like an order line.
const receiptLine = sub({
  productId: { type: oid, required: true },
  productCode: { type: String, required: true, maxlength: 20 },
  productName: { type: String, required: true, maxlength: 200 },
  quantityReceived: { ...integer(1, GOODS_RECEIPT_LIMITS.quantityMax), required: true },
  quantityAccepted: { ...integer(0, GOODS_RECEIPT_LIMITS.quantityMax), required: true },
  quantityRejected: { ...integer(0, GOODS_RECEIPT_LIMITS.quantityMax), required: true },
  rejectReason: { type: String, default: '', maxlength: GOODS_RECEIPT_LIMITS.rejectReasonMax }
});
const deliveryAddress = sub({
  addressId: { type: oid, required: true },
  label: { type: String, required: true, maxlength: 100 },
  location: { type: String, required: true, maxlength: 500 },
  areaCode: { type: String, required: true, maxlength: 80 }
});
// One payOS receipt kept on a prepaid order. No raw provider data is stored; the bank reference identifies the transfer.
const paymentReceipt = sub({
  eventId: { type: String, required: true, maxlength: 64 },
  providerOrderCode: { type: String, required: true, maxlength: 20 },
  transactionReference: { type: String, maxlength: 128 },
  amountVnd: { ...integer() },
  state: { type: String, enum: PRODUCT_PAYMENT_RECEIPT_STATES, required: true },
  reason: { type: String, maxlength: 64 },
  receivedAt: { type: Date, required: true }
});
// The payOS side of a prepaid order. Each payment link has its own order code, so paying again after a failed or
// cancelled link adds a code instead of replacing it: a late result for an older link still finds this order.
const orderPayment = sub({
  providerReferences: { type: [String], default: [], validate: (list) => list.length <= PRODUCT_PAYMENT_LIMITS.maxReferences },
  linkState: { type: String, enum: PRODUCT_PAYMENT_LINK_STATES },
  linkRequestedAt: { type: Date },
  linkExpiresAt: { type: Date },
  checkoutUrl: { type: String, maxlength: 500 },
  paymentLinkId: { type: String, maxlength: 128 },
  paidAt: { type: Date },
  receipts: { type: [paymentReceipt], default: [], validate: (list) => list.length <= PRODUCT_PAYMENT_LIMITS.maxReceipts }
});
const faultyReportPolicy = sub({
  version: { ...integer(0), required: true },
  days: { ...integer(1, 365), required: true },
  deadlineAt: { type: Date, required: true }
});
const cashPayment = sub({
  amount: { ...integer(), required: true },
  receivedAt: { type: Date, required: true },
  receivedBy: { type: oid, required: true }
});

// Collections: products, productcarts, productorders, productcustomerrefusals, productcounters, suppliers, goodsreceipts, stockadjustments (default Mongoose names).
export function productSalesModels(connection) {
  return registerModels(connection, {
    Product: {
      fields: {
        code: { type: String, required: true, maxlength: 20 },
        name: { type: String, required: true, maxlength: 200 },
        category: { type: String, enum: PRODUCT_CATEGORIES, required: true },
        petType: { type: String, enum: PRODUCT_PET_TYPES, required: true },
        description: { type: String, default: '', maxlength: 4000 },
        photos: { type: [String], default: [] },
        catalogSource: { type: String, maxlength: 100 },
        sampleCatalog: { type: Boolean, default: false },
        sellingPrice: { ...integer(), required: true },
        stockOnHand: { ...integer(), default: 0 },
        // Stock reserved by orders that have not left the shop yet. Sellable = stockOnHand - quantityHeld.
        quantityHeld: { ...integer(), default: 0 },
        visible: { type: Boolean, default: true },
        deletedAt: { type: Date },
        deletedBy: { type: oid },
        deletionReason: { type: String, maxlength: 1000 },
        // Guards stock changes (orders, returns). Product Management has its own, so a customer ordering while an Admin
        // edits the product does not make the Admin's save a conflict.
        version: { ...integer(), default: 0 },
        detailsVersion: { ...integer(), default: 0 }
      },
      indexes: [
        [{ code: 1 }, { unique: true }],
        [{ visible: 1, category: 1, petType: 1, name: 1 }, {}]
      ]
    },
    // Suppliers the shop buys from (R3 UC-69). Never deleted, only stopped. `nameKey` is the name as compared for
    // uniqueness (utils/supplier-name.js); the unique index keeps two Admins from saving the same name at once.
    Supplier: {
      fields: {
        name: { type: String, required: true, maxlength: SUPPLIER_LIMITS.nameMax },
        nameKey: { type: String, required: true, maxlength: SUPPLIER_LIMITS.nameMax * 2 },
        contactName: { type: String, default: '', maxlength: SUPPLIER_LIMITS.contactNameMax },
        // The domestic form as saved: ten digits (0936452118) or an eleven-digit landline (02838123456); a +84 number is
        // saved with 0. Empty when only an email was given.
        phone: { type: String, default: '', maxlength: SUPPLIER_LIMITS.phoneMax },
        email: { type: String, default: '', maxlength: SUPPLIER_LIMITS.emailMax },
        // The products this supplier supplies, for the record. A goods receipt is not limited to them.
        productIds: { type: [oid], default: [], validate: (ids) => ids.length <= SUPPLIER_LIMITS.productsMax },
        status: { type: String, enum: SUPPLIER_STATUSES, default: 'ACTIVE' },
        // Set when a goods receipt is saved for this supplier. It makes that save conflict with stopping the supplier at
        // the same moment, and leaves `version` alone so an Admin editing the supplier is not turned away.
        lastReceiptAt: { type: Date },
        version: { ...integer(), default: 0 }
      },
      indexes: [
        [{ nameKey: 1 }, { unique: true }],
        [{ status: 1, nameKey: 1 }, {}]
      ]
    },
    ProductCart: {
      fields: {
        customerId: { type: oid, required: true },
        lines: { type: [cartLine], default: [] },
        version: { ...integer(), default: 0 }
      },
      indexes: [[{ customerId: 1 }, { unique: true }]]
    },
    ProductOrder: {
      fields: {
        code: { type: String, required: true, maxlength: 20 },
        channel: { type: String, enum: ['ONLINE', COUNTER_CHANNEL], default: 'ONLINE' },
        customerId: { type: oid, required() { return this.channel !== COUNTER_CHANNEL; } },
        counterCreatedBy: { type: oid, required() { return this.channel === COUNTER_CHANNEL; } },
        counterCreatedByName: { type: String, maxlength: 100 },
        counterCustomerName: { type: String, maxlength: 100 },
        cashPayment: { type: cashPayment },
        completedAt: { type: Date },
        cancelledAt: { type: Date },
        cancelledBy: { type: String, enum: ['CUSTOMER', 'STAFF', 'SYSTEM'] },
        cancelIdempotencyKey: { type: String, maxlength: 128 },
        tierDiscount: { ...integer(), default: 0 },
        tierCode: { type: String, enum: [...CUSTOMER_TIERS, null], default: null },
        tierPolicyVersion: { ...integer(1), default: null, validate: value => value === null || Number.isSafeInteger(value) },
        lines: { type: [orderLine], required: true },
        receiveMethod: { type: String, enum: [...PRODUCT_RECEIVE_METHODS, COUNTER_RECEIVE_METHOD], required: true },
        deliveryAddress: { type: deliveryAddress },
        subtotal: { ...integer(), required: true },
        shippingFee: { ...integer(), required: true },
        total: { ...integer(), required: true },
        paymentMethod: { type: String, enum: [...PRODUCT_PAYMENT_METHODS, ...COUNTER_PAYMENT_METHODS], required: true },
        paid: { type: Boolean, default: false },
        // Prepaid orders only: when the payment is due (counted from the time of ordering) and the payOS state.
        paymentDeadlineAt: { type: Date },
        payment: { type: orderPayment },
        trackingCode: { type: String, maxlength: 64 },
        handedToCarrierAt: { type: Date },
        status: { type: String, enum: [...new Set([...PRODUCT_ORDER_STATUSES, ...COUNTER_ORDER_STATUSES])], default: 'PLACED' },
        pickupDeadlineAt: { type: Date },
        // Serializes faulty-item submissions against the same purchased quantities without changing order state.
        faultyClaimSubmissionVersion: { ...integer(), select: false },
        deliveredAt: { type: Date },
        deliveredBy: { type: String, enum: PRODUCT_DELIVERED_BY },
        // Entered when the order goes back (the carrier's own words), then the shop's reason when it confirms the return.
        carrierReturnReason: { type: String, maxlength: PRODUCT_RETURN_LIMITS.carrierReasonMax },
        returnReason: { type: String, enum: PRODUCT_RETURN_REASONS },
        returnNote: { type: String, maxlength: PRODUCT_RETURN_LIMITS.noteMax },
        returnedAt: { type: Date },
        // An accounting refund obligation for a paid order that was cancelled or returned. Accounting pays outside PWC.
        refundMarked: { type: Boolean, default: false },
        // The amount accounting refunds for a marked order, integer VND (GBR-37). Not set until the order is marked.
        refundAmountVnd: { ...integer() },
        idempotencyKey: { type: String, required: true, maxlength: 128 },
        requestFingerprint: { type: String, required: true, maxlength: 128 },
        version: { ...integer(), default: 0 }
      },
      indexes: [
        [{ code: 1 }, { unique: true }],
        [{ customerId: 1, createdAt: -1 }, {}],
        [{ 'lines.productId': 1 }, {}],
        [{ customerId: 1, idempotencyKey: 1 }, { unique: true }],
        [{ status: 1, createdAt: -1 }, {}],
        [{ counterCreatedBy: 1, idempotencyKey: 1 }, { unique: true, partialFilterExpression: { channel: COUNTER_CHANNEL } }],
        [{ channel: 1, status: 1, createdAt: 1, _id: 1 }, {}],
        [{ status: 1, receiveMethod: 1, pickupDeadlineAt: 1, _id: 1 }, {}],
        [{ status: 1, receiveMethod: 1, handedToCarrierAt: 1, _id: 1 }, {}],
        [{ status: 1, paymentMethod: 1, paymentDeadlineAt: 1, _id: 1 }, { partialFilterExpression: { paymentMethod: 'PREPAID', paid: false } }],
        [{ 'payment.providerReferences': 1 }, { unique: true, partialFilterExpression: { 'payment.providerReferences': { $type: 'string' } } }]
      ]
    },
    // One record per refused order (the order id is unique, so a refusal is never counted twice).
    // A customer's refusal count is the number of their records.
    ProductCustomerRefusal: {
      fields: {
        customerId: { type: oid, required: true },
        orderId: { type: oid, required: true },
        reason: { type: String, enum: PRODUCT_REFUSAL_REASONS, required: true },
        occurredAt: { type: Date, required: true }
      },
      indexes: [
        [{ orderId: 1 }, { unique: true }],
        [{ customerId: 1 }, {}]
      ]
    },
    // A goods receipt (R3 UC-70). Never edited or deleted. `number` is the numeric part of `code` (PN-0012 is 12),
    // kept so the next code is never behind the highest one in use.
    GoodsReceipt: {
      fields: {
        code: { type: String, required: true, maxlength: 20 },
        number: { ...integer(1), required: true },
        supplierId: { type: oid, required: true },
        supplierName: { type: String, required: true, maxlength: SUPPLIER_LIMITS.nameMax },
        // The day of receiving in Vietnam, as YYYY-MM-DD; set by the system when the receipt is saved.
        receivedOn: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/u },
        recorderId: { type: oid, required: true },
        recorderName: { type: String, required: true, maxlength: 100 },
        lines: { type: [receiptLine], required: true },
        totalReceived: { ...integer(), required: true },
        totalAccepted: { ...integer(), required: true },
        totalRejected: { ...integer(), required: true },
        // D-218, as for orders: the key of the save and a fingerprint of what was sent, so a repeat returns this receipt.
        idempotencyKey: { type: String, required: true, maxlength: 128 },
        requestFingerprint: { type: String, required: true, maxlength: 128 }
      },
      indexes: [
        [{ code: 1 }, { unique: true }],
        [{ number: -1 }, { unique: true }],
        [{ recorderId: 1, idempotencyKey: 1 }, { unique: true }],
        [{ 'lines.productId': 1, createdAt: -1, _id: -1 }, {}]
      ]
    },
    StockAdjustment: {
      fields: {
        code: { type: String, required: true, maxlength: 20 },
        number: { ...integer(1), required: true },
        productId: { type: oid, required: true },
        productCode: { type: String, required: true, maxlength: 20 },
        productName: { type: String, required: true, maxlength: 200 },
        type: { type: String, enum: STOCK_ADJUSTMENT_TYPES, required: true },
        quantity: { ...integer(1, STOCK_ADJUSTMENT_LIMITS.quantityMax), required: true },
        reason: { type: String, enum: STOCK_ADJUSTMENT_REASONS, required: true },
        stockOnHandBefore: { ...integer() },
        stockOnHandAfter: { ...integer() },
        quantityHeldSnapshot: { ...integer() },
        note: { type: String, default: '', maxlength: STOCK_ADJUSTMENT_LIMITS.noteMax },
        referenceCode: { type: String, default: '', maxlength: STOCK_ADJUSTMENT_LIMITS.referenceCodeMax },
        recorderId: { type: oid, required: true },
        recorderName: { type: String, required: true, maxlength: 100 },
        idempotencyKey: { type: String, required: true, maxlength: 128 },
        requestFingerprint: { type: String, required: true, maxlength: 128 }
      },
      indexes: [
        [{ code: 1 }, { unique: true }],
        [{ number: 1 }, { unique: true }],
        [{ recorderId: 1, idempotencyKey: 1 }, { unique: true }],
        [{ createdAt: -1, _id: -1 }, {}],
        [{ productId: 1, createdAt: -1, _id: -1 }, {}]
      ]
    },
    ProductCounter: {
      fields: {
        _id: { type: String, required: true },
        value: { ...integer(), default: 0 }
      },
      indexes: []
    },
    FaultyProductClaim: {
      fields: {
        code: { type: String, required: true, maxlength: 20 },
        number: { ...integer(1), required: true },
        orderId: { type: oid, required: true },
        orderCode: { type: String, required: true, maxlength: 20 },
        orderDeliveredAt: { type: Date, required: true },
        reportPolicy: { type: faultyReportPolicy, immutable: true },
        customerId: { type: oid, required: true },
        customerName: { type: String, required: true, maxlength: 100 },
        productId: { type: oid, required: true },
        productCode: { type: String, required: true, maxlength: 20 },
        productName: { type: String, required: true, maxlength: 200 },
        orderedQuantity: { ...integer(1), required: true },
        unitPriceVnd: { ...integer(), required: true },
        unitDiscountVnd: { ...integer(), immutable: true },
        quantity: { ...integer(1), required: true },
        problemType: { type: String, enum: FAULTY_CLAIM_PROBLEM_TYPES, required: true },
        description: { type: String, default: '', maxlength: FAULTY_CLAIM_LIMITS.descriptionMax },
        photoIds: {
          type: [String],
          required: true,
          validate: list => Array.isArray(list) && list.length >= FAULTY_CLAIM_LIMITS.minPhotos && list.length <= FAULTY_CLAIM_LIMITS.maxPhotos
        },
        status: { type: String, enum: FAULTY_CLAIM_STATUSES, default: 'WAITING_CHECK' },
        inspectionResult: { type: String, maxlength: FAULTY_CLAIM_LIMITS.inspectionMax },
        inspectedBy: { type: oid },
        inspectedByName: { type: String, maxlength: 100 },
        inspectedAt: { type: Date },
        decision: { type: String, enum: FAULTY_CLAIM_DECISIONS },
        decisionNote: { type: String, maxlength: FAULTY_CLAIM_LIMITS.decisionNoteMax },
        refundAmountVnd: { ...integer() },
        compensationAmountVnd: { ...integer() },
        decidedBy: { type: oid },
        decidedByName: { type: String, maxlength: 100 },
        decidedAt: { type: Date },
        exchangeSentBy: { type: oid },
        exchangeSentByName: { type: String, maxlength: 100 },
        exchangeSentAt: { type: Date },
        idempotencyKey: { type: String, required: true, maxlength: 128 },
        requestFingerprint: { type: String, required: true, maxlength: 128 },
        version: { ...integer(), default: 0 }
      },
      indexes: [
        [{ code: 1 }, { unique: true }],
        [{ number: 1 }, { unique: true }],
        [{ customerId: 1, idempotencyKey: 1 }, { unique: true }],
        [{ orderId: 1, productId: 1, status: 1 }, {}],
        [{ status: 1, createdAt: -1, _id: -1 }, {}],
        [{ productId: 1, status: 1, exchangeSentAt: -1, _id: -1 }, {}]
      ]
    },
    // Customer rating of one purchased product line on a delivered/picked-up online order (R3 GBR-54, UC-97, UC-98).
    // Unique per order line (orderId + productId). Lifecycle: SHOWN -> HIDDEN -> SHOWN.
    ProductRating: {
      fields: {
        orderId: { type: oid, required: true },
        orderCode: { type: String, required: true, maxlength: 20 },
        productId: { type: oid, required: true },
        productCode: { type: String, required: true, maxlength: 20 },
        productName: { type: String, required: true, maxlength: 200 },
        customerId: { type: oid, required: true },
        customerName: { type: String, required: true, maxlength: 100 },
        rating: { ...integer(PRODUCT_RATING_LIMITS.minStars, PRODUCT_RATING_LIMITS.maxStars), required: true },
        comment: { type: String, default: '', maxlength: PRODUCT_RATING_LIMITS.commentMax },
        submittedAt: { type: Date, required: true },
        status: { type: String, enum: PRODUCT_RATING_STATUSES, default: 'SHOWN', required: true },
        hiddenReason: { type: String, maxlength: PRODUCT_RATING_LIMITS.hideReasonMax },
        hiddenBy: { type: oid },
        hiddenByName: { type: String, maxlength: 100 },
        hiddenAt: { type: Date },
        version: { ...integer(), default: 0 }
      },
      indexes: [
        [{ orderId: 1, productId: 1 }, { unique: true }],
        [{ productId: 1, status: 1, submittedAt: -1, _id: -1 }, {}],
        [{ submittedAt: -1, _id: -1 }, {}],
        [{ status: 1, rating: 1, submittedAt: -1, _id: -1 }, {}],
        [{ customerId: 1, orderId: 1 }, {}]
      ]
    }
  });
}
