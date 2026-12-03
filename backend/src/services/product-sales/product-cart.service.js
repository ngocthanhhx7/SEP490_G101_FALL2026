import { productSalesModels } from '../../models/product.model.js';
import { createProductPricingEligibility } from './product-pricing-eligibility.service.js';
import { PRODUCT_LIMITS, PRODUCT_DEMO_SHIPPING_FEE_VND } from '../../constants/product-fields.js';
import { parseAddCartLine, parseSetCartLine, parseRemoveCartLine, parseRemoveCartLines } from '../../validators/product-cart.validator.js';
import { priceProductOrder, ProductOrderAmountError, sellableQuantity } from './product-order-pricing.js';
import { productSalesErrors, requireCustomer } from './product-sales-errors.js';
import { createUnitOfWork } from '../unit-of-work.service.js';

export function createProductCartService({ connection, eligibility = createProductPricingEligibility({ connection }) }) {
  const { Product, ProductCart } = productSalesModels(connection);
  const unitOfWork = createUnitOfWork(connection);

  async function view(customerId, session = null) {
    const cart = await ProductCart.findOne({ customerId }).session(session).lean();
    const lines = cart?.lines ?? [];
    const products = lines.length
      ? await Product.find({ _id: { $in: lines.map((line) => line.productId) } }).session(session).lean() : [];
    const byId = new Map(products.map((product) => [String(product._id), product]));
    const items = lines.map((line) => {
      const product = byId.get(String(line.productId));
      const purchasable = Boolean(product?.visible && !product.deletedAt);
      const available = purchasable ? sellableQuantity(product) : 0;
      return {
        productId: String(line.productId),
        code: product?.code ?? null,
        name: product?.name ?? null,
        category: product?.category ?? null,
        petType: product?.petType ?? null,
        photos: product?.photos ?? [],
        unitPrice: product?.sellingPrice ?? 0,
        quantity: line.quantity,
        lineTotal: (product?.sellingPrice ?? 0) * line.quantity,
        available,
        purchasable,
        exceedsAvailable: line.quantity > available
      };
    });
    const pricing = await eligibility.read(customerId, { session });
    let totals;
    try {
      totals = priceProductOrder({ lines: items, discountBps: pricing.discountBps, allowEmpty: true });
    } catch (error) {
      if (error instanceof ProductOrderAmountError) throw productSalesErrors.amountOutOfRange();
      throw error;
    }
    const pricedItems = items.map((item, index) => {
      const unitDiscount = totals.unitDiscounts[index];
      return { ...item, unitDiscount, discountedUnitPrice: item.unitPrice - unitDiscount,
        netLineTotal: item.lineTotal - unitDiscount * item.quantity };
    });
    // Checkout applies this tariff only after the address is confirmed served. The cart total excludes delivery.
    return { lines: pricedItems, lineCount: items.length, subtotal: totals.subtotal, total: totals.total,
      tierCode: pricing.tierCode, tierDiscount: totals.tierDiscount, prepaidOnly: pricing.prepaidOnly,
      deliveryFee: PRODUCT_DEMO_SHIPPING_FEE_VND, hasUnavailable: items.some((item) => item.exceedsAvailable) };
  }

  // A hidden or missing product is treated as not found; a product with nothing sellable is out of stock (MSG98).
  async function sellableProduct(productId) {
    const product = await Product.findOne({ _id: productId, visible: true, deletedAt: null }).lean();
    if (!product) throw productSalesErrors.notFound();
    const available = sellableQuantity(product);
    if (available <= 0) throw productSalesErrors.outOfStock(productId);
    return { product, available };
  }

  return Object.freeze({
    async read(actor) {
      return view(requireCustomer(actor));
    },
    // Adds to the existing quantity; nothing is reserved until an order is placed (GBR-35).
    async addLine(actor, body) {
      const customerId = requireCustomer(actor);
      const { productId, quantity } = parseAddCartLine(body);
      const { available } = await sellableProduct(productId);
      if (quantity > available) throw productSalesErrors.exceedsAvailable(productId, available);
      try {
        await ProductCart.updateOne({ customerId }, { $setOnInsert: { customerId, lines: [], version: 0 } }, { upsert: true });
      } catch (error) { if (error?.code !== 11000) throw error; }
      return unitOfWork.run(async (session) => {
        const cart = await ProductCart.findOne({ customerId }).session(session).lean();
        const existing = cart.lines.find((line) => String(line.productId) === productId.toLowerCase());
        const currentQuantity = existing?.quantity ?? 0;
        if (quantity > available - currentQuantity) throw productSalesErrors.exceedsAvailable(productId, available);
        const next = currentQuantity + quantity;
        if (existing) {
          await ProductCart.updateOne({ customerId, 'lines.productId': productId },
            { $set: { 'lines.$.quantity': next }, $inc: { version: 1 } }, { session, runValidators: true });
        } else {
          if (cart.lines.length >= PRODUCT_LIMITS.maxCartLines) throw productSalesErrors.cartFull();
          await ProductCart.updateOne({ customerId, 'lines.productId': { $ne: productId } },
            { $push: { lines: { productId, quantity } }, $inc: { version: 1 } }, { session, runValidators: true });
        }
        return view(customerId, session);
      });
    },
    async setLine(actor, productId, body) {
      const customerId = requireCustomer(actor);
      const input = parseSetCartLine(productId, body);
      const { available } = await sellableProduct(input.productId);
      if (input.quantity > available) throw productSalesErrors.exceedsAvailable(input.productId, available);
      return unitOfWork.run(async (session) => {
        const result = await ProductCart.updateOne({ customerId, 'lines.productId': input.productId },
          { $set: { 'lines.$.quantity': input.quantity }, $inc: { version: 1 } }, { session, runValidators: true });
        if (result.matchedCount === 0) throw productSalesErrors.cartLineNotFound();
        return view(customerId, session);
      });
    },
    // Removing an absent line is a no-op, so retries are safe.
    async removeLine(actor, productId) {
      const customerId = requireCustomer(actor);
      const input = parseRemoveCartLine(productId);
      await ProductCart.updateOne({ customerId }, { $pull: { lines: { productId: input.productId } }, $inc: { version: 1 } });
      return view(customerId);
    },
    async removeLines(actor, body) {
      const customerId = requireCustomer(actor);
      const { productIds } = parseRemoveCartLines(body);
      return unitOfWork.run(async session => {
        await ProductCart.updateOne({ customerId, 'lines.productId': { $in: productIds } },
          { $pull: { lines: { productId: { $in: productIds } } }, $inc: { version: 1 } }, { session });
        return view(customerId, session);
      });
    }
  });
}
