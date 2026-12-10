import { productSalesModels } from '../../models/product.model.js';
import { parseStockHistoryPosition } from '../../validators/stock-list.validator.js';
import { createScopedCursor } from '../../utils/scoped-cursor.js';

const escapeRegex = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const DAY_MS = 86_400_000;

// A total order across collections, including deliberately identical timestamps and ObjectIds.
function afterPosition(position, kind, dateField = 'createdAt') {
  const conditions = [
    { [dateField]: { $lt: position.createdAt } },
    { [dateField]: position.createdAt, _id: { $lt: position.id } }
  ];
  if (kind < (position.kind ?? 'GOODS_RECEIPT')) {
    conditions.push({ [dateField]: position.createdAt, _id: position.id });
  }
  return { $or: conditions };
}
function newestFirst(a, b) {
  const time = Date.parse(b.occurredAt) - Date.parse(a.occurredAt);
  if (time) return time;
  if (a.id !== b.id) return a.id > b.id ? -1 : 1;
  return a.kind === b.kind ? 0 : a.kind > b.kind ? -1 : 1;
}

function buildVietnamDateRange(from, to) {
  const range = {};
  if (from) range.$gte = new Date(`${from}T00:00:00.000+07:00`);
  if (to) range.$lt = new Date(new Date(`${to}T00:00:00.000+07:00`).getTime() + DAY_MS);
  return Object.keys(range).length ? range : null;
}

function toGlobalReceipt(doc) {
  const lines = (doc.lines ?? []).map(line => ({
    productId: String(line.productId),
    productCode: line.productCode,
    productName: line.productName,
    quantityReceived: line.quantityReceived,
    quantityAccepted: line.quantityAccepted,
    quantityRejected: line.quantityRejected,
    rejectReason: line.rejectReason ?? ''
  }));
  const firstLine = lines[0];
  return {
    id: String(doc._id),
    kind: 'GOODS_RECEIPT',
    referenceCode: doc.code,
    occurredAt: doc.createdAt.toISOString(),
    receivedOn: doc.receivedOn,
    supplierName: doc.supplierName,
    recorderName: doc.recorderName,
    quantityChange: doc.totalAccepted,
    totalReceived: doc.totalReceived,
    totalAccepted: doc.totalAccepted,
    totalRejected: doc.totalRejected,
    productCode: firstLine?.productCode ?? '',
    productName: firstLine?.productName ?? '',
    lineCount: lines.length,
    lines
  };
}

function toGlobalAdjustment(doc) {
  return {
    id: String(doc._id),
    kind: 'STOCK_ADJUSTMENT',
    adjustmentType: doc.type,
    referenceCode: doc.code,
    occurredAt: doc.createdAt.toISOString(),
    productId: String(doc.productId),
    productCode: doc.productCode,
    productName: doc.productName,
    reason: doc.reason,
    recorderName: doc.recorderName,
    quantityChange: doc.type === 'INCREASE' ? doc.quantity : -doc.quantity,
    stockOnHandBefore: doc.stockOnHandBefore ?? null,
    stockOnHandAfter: doc.stockOnHandAfter ?? null,
    quantityHeldSnapshot: doc.quantityHeldSnapshot ?? null,
    note: doc.note ?? '',
    referenceVoucherCode: doc.referenceCode ?? ''
  };
}

function toGlobalExchange(doc) {
  return {
    id: String(doc._id),
    kind: 'FAULTY_EXCHANGE',
    referenceCode: doc.code,
    occurredAt: doc.exchangeSentAt.toISOString(),
    productId: String(doc.productId),
    productCode: doc.productCode,
    productName: doc.productName,
    orderCode: doc.orderCode,
    customerName: doc.customerName,
    recorderName: doc.exchangeSentByName || 'Sale Staff',
    quantityChange: -doc.quantity
  };
}

export function createStockHistoryService({ connection, cursorSecret, clock = Date.now }) {
  const { GoodsReceipt, StockAdjustment, FaultyProductClaim } = productSalesModels(connection);
  let codec;
  const cursorCodec = () => (codec ??= createScopedCursor({ secret: cursorSecret, namespace: 'stock-receipt-history', clock }));
  return Object.freeze({
    async page({ actorId, productId, limit, cursor }) {
      const context = { actor: actorId, product: productId };
      const position = cursor ? parseStockHistoryPosition(cursorCodec().decode(cursor, context)) : null;
      const receiptFilter = { 'lines.productId': productId, ...(position ? afterPosition(position, 'GOODS_RECEIPT') : {}) };
      const adjustmentFilter = { productId, ...(position ? afterPosition(position, 'STOCK_ADJUSTMENT') : {}) };
      const exchangeFilter = {
        productId,
        status: 'EXCHANGE_SENT',
        exchangeSentAt: { $ne: null },
        ...(position ? afterPosition(position, 'FAULTY_EXCHANGE', 'exchangeSentAt') : {})
      };
      const [receipts, adjustments, exchanges] = await Promise.all([
        GoodsReceipt.find(receiptFilter, { code: 1, createdAt: 1, receivedOn: 1, supplierName: 1,
          lines: { $elemMatch: { productId } } }).sort({ createdAt: -1, _id: -1 }).limit(limit + 1).maxTimeMS(5000).lean(),
        StockAdjustment.find(adjustmentFilter, {
          code: 1, createdAt: 1, type: 1, quantity: 1, reason: 1, recorderName: 1,
          stockOnHandBefore: 1, stockOnHandAfter: 1, quantityHeldSnapshot: 1, note: 1, referenceCode: 1
        }).sort({ createdAt: -1, _id: -1 }).limit(limit + 1).maxTimeMS(5000).lean(),
        FaultyProductClaim.find(exchangeFilter, { code: 1, quantity: 1, exchangeSentAt: 1, exchangeSentByName: 1 })
          .sort({ exchangeSentAt: -1, _id: -1 }).limit(limit + 1).maxTimeMS(5000).lean()
      ]);
      const candidates = [
        ...receipts.map(doc => ({ id: String(doc._id), kind: 'GOODS_RECEIPT', referenceCode: doc.code,
          occurredAt: doc.createdAt.toISOString(), receivedOn: doc.receivedOn, supplierName: doc.supplierName, quantityChange: doc.lines[0].quantityAccepted })),
        ...adjustments.map(doc => ({
          id: String(doc._id),
          kind: 'STOCK_ADJUSTMENT',
          adjustmentType: doc.type,
          referenceCode: doc.code,
          occurredAt: doc.createdAt.toISOString(),
          reason: doc.reason,
          recorderName: doc.recorderName,
          quantityChange: doc.type === 'INCREASE' ? doc.quantity : -doc.quantity,
          stockOnHandBefore: doc.stockOnHandBefore ?? null,
          stockOnHandAfter: doc.stockOnHandAfter ?? null,
          quantityHeldSnapshot: doc.quantityHeldSnapshot ?? null,
          note: doc.note ?? '',
          referenceVoucherCode: doc.referenceCode ?? ''
        })),
        ...exchanges.map(doc => ({ id: String(doc._id), kind: 'FAULTY_EXCHANGE', referenceCode: doc.code,
          occurredAt: doc.exchangeSentAt.toISOString(), recorderName: doc.exchangeSentByName || 'Sale Staff',
          quantityChange: -doc.quantity }))
      ].sort(newestFirst);
      const items = candidates.slice(0, limit), last = items.at(-1);
      return { items, nextCursor: candidates.length > limit
        ? cursorCodec().encode({ id: last.id, createdAt: last.occurredAt, kind: last.kind }, context) : null };
    },
    async listGlobal({ search, kind, from, to, page, limit }) {
      const cap = page * limit;
      const dateRange = buildVietnamDateRange(from, to);
      const pattern = search ? { $regex: escapeRegex(search), $options: 'i' } : null;

      const includeReceipts = kind === 'ALL' || kind === 'GOODS_RECEIPT';
      const includeAdjustments = ['ALL', 'STOCK_ADJUSTMENT', 'ADJUSTMENT_INCREASE', 'ADJUSTMENT_DECREASE'].includes(kind);
      const includeExchanges = kind === 'ALL' || kind === 'FAULTY_EXCHANGE';

      const receiptFilter = {
        ...(dateRange ? { createdAt: dateRange } : {}),
        ...(pattern ? {
          $or: [
            { code: pattern },
            { supplierName: pattern },
            { recorderName: pattern },
            { 'lines.productCode': pattern },
            { 'lines.productName': pattern }
          ]
        } : {})
      };
      const adjustmentFilter = {
        ...(kind === 'ADJUSTMENT_INCREASE' ? { type: 'INCREASE' } : {}),
        ...(kind === 'ADJUSTMENT_DECREASE' ? { type: 'DECREASE' } : {}),
        ...(dateRange ? { createdAt: dateRange } : {}),
        ...(pattern ? {
          $or: [
            { code: pattern },
            { productCode: pattern },
            { productName: pattern },
            { recorderName: pattern },
            { referenceCode: pattern }
          ]
        } : {})
      };
      const exchangeFilter = {
        status: 'EXCHANGE_SENT',
        exchangeSentAt: dateRange ?? { $ne: null },
        ...(pattern ? {
          $or: [
            { code: pattern },
            { orderCode: pattern },
            { productCode: pattern },
            { productName: pattern },
            { exchangeSentByName: pattern }
          ]
        } : {})
      };

      const [receipts, receiptTotal, adjustments, adjustmentTotal, exchanges, exchangeTotal] = await Promise.all([
        includeReceipts
          ? GoodsReceipt.find(receiptFilter, {
            code: 1, createdAt: 1, receivedOn: 1, supplierName: 1, recorderName: 1,
            totalReceived: 1, totalAccepted: 1, totalRejected: 1, lines: 1
          }).sort({ createdAt: -1, _id: -1 }).limit(cap).maxTimeMS(5000).lean()
          : [],
        includeReceipts ? GoodsReceipt.countDocuments(receiptFilter).maxTimeMS(5000) : 0,
        includeAdjustments
          ? StockAdjustment.find(adjustmentFilter, {
            code: 1, createdAt: 1, productId: 1, productCode: 1, productName: 1,
            type: 1, quantity: 1, reason: 1, recorderName: 1,
            stockOnHandBefore: 1, stockOnHandAfter: 1, quantityHeldSnapshot: 1, note: 1, referenceCode: 1
          }).sort({ createdAt: -1, _id: -1 }).limit(cap).maxTimeMS(5000).lean()
          : [],
        includeAdjustments ? StockAdjustment.countDocuments(adjustmentFilter).maxTimeMS(5000) : 0,
        includeExchanges
          ? FaultyProductClaim.find(exchangeFilter, {
            code: 1, orderCode: 1, customerName: 1, productId: 1, productCode: 1, productName: 1,
            quantity: 1, exchangeSentAt: 1, exchangeSentByName: 1
          }).sort({ exchangeSentAt: -1, _id: -1 }).limit(cap).maxTimeMS(5000).lean()
          : [],
        includeExchanges ? FaultyProductClaim.countDocuments(exchangeFilter).maxTimeMS(5000) : 0
      ]);

      const merged = [
        ...receipts.map(toGlobalReceipt),
        ...adjustments.map(toGlobalAdjustment),
        ...exchanges.map(toGlobalExchange)
      ].sort(newestFirst);

      const start = (page - 1) * limit;
      return {
        items: merged.slice(start, start + limit),
        page,
        limit,
        total: receiptTotal + adjustmentTotal + exchangeTotal
      };
    }
  });
}
