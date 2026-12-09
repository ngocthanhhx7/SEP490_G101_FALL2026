import { beforeAll, afterAll, beforeEach, describe, test, expect } from '@jest/globals';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import mongoose from 'mongoose';
import { productSalesModels } from '../../src/models/product.model.js';
import { createProductCatalogService } from '../../src/services/product-sales/product-catalog.service.js';
import { createProductRatingService } from '../../src/services/product-sales/product-rating.service.js';

const oid = () => new mongoose.Types.ObjectId();
let replica, connection, models, catalog, ratings;

beforeAll(async () => {
  replica = await MongoMemoryReplSet.create({ binary: { version: '8.0.34' }, replSet: { count: 1 } });
  connection = await mongoose.createConnection(replica.getUri(), { dbName: 'synthetic_product_catalog_filters' }).asPromise();
  models = productSalesModels(connection);
  await Promise.all([
    models.Product.createCollection(),
    models.ProductRating.createCollection()
  ]);
  await Promise.all([
    models.Product.createIndexes(),
    models.ProductRating.createIndexes()
  ]);
  catalog = createProductCatalogService({ connection });
  ratings = createProductRatingService({ connection });
});

afterAll(async () => {
  if (connection) await connection.close();
  if (replica) await replica.stop();
});

beforeEach(async () => {
  await Promise.all([
    models.Product.deleteMany({}),
    models.ProductRating.deleteMany({})
  ]);
});

describe('Product catalog pre-pagination filtering, sorting and rating distribution', () => {
  test('filters by price range, stock, minRating and sorts across all products before pagination', async () => {
    const t0 = Date.parse('2026-11-01T00:00:00.000Z');
    const docs = await models.Product.create([
      { code: 'SP-0001', name: 'Sản phẩm A', category: 'FOOD', petType: 'DOG', sellingPrice: 300000, stockOnHand: 10, quantityHeld: 0, visible: true, createdAt: new Date(t0 + 1000) },
      { code: 'SP-0002', name: 'Sản phẩm B', category: 'FOOD', petType: 'CAT', sellingPrice: 80000, stockOnHand: 5, quantityHeld: 5, visible: true, createdAt: new Date(t0 + 2000) },
      { code: 'SP-0003', name: 'Sản phẩm C', category: 'ACCESSORY', petType: 'DOG', sellingPrice: 120000, stockOnHand: 12, quantityHeld: 2, visible: true, createdAt: new Date(t0 + 4000) },
      { code: 'SP-0004', name: 'Sản phẩm D', category: 'FOOD', petType: 'CAT', sellingPrice: 210000, stockOnHand: 8, quantityHeld: 0, visible: true, createdAt: new Date(t0 + 3000) },
      { code: 'SP-0005', name: 'Sản phẩm E ẩn', category: 'FOOD', petType: 'DOG', sellingPrice: 50000, stockOnHand: 10, quantityHeld: 0, visible: false, createdAt: new Date(t0 + 5000) }
    ]);

    const addRating = (product, stars, idx) => models.ProductRating.create({
      orderId: oid(),
      orderCode: `DH-00${idx}`,
      productId: product._id,
      productCode: product.code,
      productName: product.name,
      customerId: oid(),
      customerName: 'Nguyễn Văn An',
      rating: stars,
      comment: 'Tốt',
      submittedAt: new Date(t0 + idx * 1000),
      status: 'SHOWN'
    });

    // SP-0001: 5, 5, 4 -> avg 4.7
    await addRating(docs[0], 5, 1);
    await addRating(docs[0], 5, 2);
    await addRating(docs[0], 4, 3);
    // SP-0003: 3 -> avg 3.0
    await addRating(docs[2], 3, 4);
    // SP-0004: 5, 3 -> avg 4.0
    await addRating(docs[3], 5, 5);
    await addRating(docs[3], 3, 6);
    // Hidden rating on SP-0003 should NOT affect average or distribution
    await models.ProductRating.create({
      orderId: oid(),
      orderCode: 'DH-0099',
      productId: docs[2]._id,
      productCode: docs[2].code,
      productName: docs[2].name,
      customerId: oid(),
      customerName: 'Nguyễn Văn Bình',
      rating: 5,
      comment: 'Ẩn',
      submittedAt: new Date(t0 + 99000),
      status: 'HIDDEN',
      hiddenReason: 'Spam'
    });

    // Price ascending across all products before pagination (limit 2 -> page 1 has cheapest 2)
    const asc1 = await catalog.list({ sort: 'price_asc', page: '1', limit: '2' });
    expect(asc1.total).toBe(4);
    expect(asc1.items.map((item) => item.code)).toEqual(['SP-0002', 'SP-0003']);
    const asc2 = await catalog.list({ sort: 'price_asc', page: '2', limit: '2' });
    expect(asc2.items.map((item) => item.code)).toEqual(['SP-0004', 'SP-0001']);

    // Price descending
    const desc1 = await catalog.list({ sort: 'price_desc', page: '1', limit: '2' });
    expect(desc1.items.map((item) => item.code)).toEqual(['SP-0001', 'SP-0004']);

    // In-stock filter excludes SP-0002 (stockOnHand === quantityHeld)
    const inStockOnly = await catalog.list({ inStock: 'true', sort: 'price_asc', limit: '10' });
    expect(inStockOnly.total).toBe(3);
    expect(inStockOnly.items.map((item) => item.code)).toEqual(['SP-0003', 'SP-0004', 'SP-0001']);

    // Price range + inStock
    const ranged = await catalog.list({ minPrice: '100000', maxPrice: '250000', inStock: 'true' });
    expect(ranged.total).toBe(2);
    expect(ranged.items.map((item) => item.code)).toEqual(['SP-0003', 'SP-0004']);

    // minRating=4 + sort=rating_desc across entire dataset before pagination
    const topRatedPage1 = await catalog.list({ minRating: '4', sort: 'rating_desc', page: '1', limit: '1' });
    expect(topRatedPage1.total).toBe(2);
    expect(topRatedPage1.items.map((item) => item.code)).toEqual(['SP-0001']);
    const topRatedPage2 = await catalog.list({ minRating: '4', sort: 'rating_desc', page: '2', limit: '1' });
    expect(topRatedPage2.items.map((item) => item.code)).toEqual(['SP-0004']);

    // Public rating list returns exact 5-star distribution for SP-0001
    const pubRatings = await ratings.listPublic(String(docs[0]._id), {});
    expect(pubRatings.summary).toEqual({ average: 4.7, count: 3 });
    expect(pubRatings.distribution).toEqual({ 1: 0, 2: 0, 3: 0, 4: 1, 5: 2 });
  });
});
