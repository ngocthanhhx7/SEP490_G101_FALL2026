import { createApp } from '../../src/app.js';
import { connectDatabase } from '../../src/config/database.js';
import { loadConfig } from '../../src/config/environment.js';
import { identityModels } from '../../src/models/identity.model.js';
import { productSalesModels } from '../../src/models/product.model.js';
import { userModel } from '../../src/models/user.model.js';
import { createContactCrypto } from '../../src/services/contact-crypto.service.js';
import { provisionDeploymentStorage } from '../../src/services/deployment-storage.service.js';
import { provisionStorefrontCatalog } from '../../src/services/product-sales/storefront-catalog-provisioning.service.js';

const DAY_MS = 86_400_000;

const DEMO_USERS = [
  { fixtureKey: 'rating-demo-customer-an', displayName: 'Nguyễn Văn An', roles: ['CUSTOMER'], email: 'an.rating@demo.pawworld.example' },
  { fixtureKey: 'rating-demo-customer-linh', displayName: 'Trần Thị Mai Linh', roles: ['CUSTOMER'], email: 'linh.rating@demo.pawworld.example' },
  { fixtureKey: 'rating-demo-customer-khoi', displayName: 'Phạm Minh Khôi', roles: ['CUSTOMER'], email: 'khoi.rating@demo.pawworld.example' },
  { fixtureKey: 'rating-demo-admin', displayName: 'Nguyễn Quản Trị', roles: ['ADMIN'], email: 'admin.rating@demo.pawworld.example' }
];

async function ensureUser(User, Contact, crypto, spec) {
  let user = await User.findOne({ fixtureKey: spec.fixtureKey }).lean();
  if (!user) {
    const created = await User.create({
      displayName: spec.displayName,
      roles: spec.roles,
      state: 'ACTIVE',
      synthetic: false,
      fixtureKey: spec.fixtureKey
    });
    user = created.toObject();
  }
  const { canonicalValue, lookupKey } = crypto.lookup('EMAIL', spec.email);
  const hasContact = await Contact.exists({ channel: 'EMAIL', lookupKey });
  if (!hasContact) {
    await Contact.create({
      userId: user._id,
      channel: 'EMAIL',
      lookupKey,
      canonicalCiphertext: crypto.encrypt(canonicalValue),
      state: 'VERIFIED',
      verifiedAt: new Date()
    });
  }
  return user;
}

async function ensureOrder(ProductOrder, spec) {
  const existing = await ProductOrder.findOne({ code: spec.code }).lean();
  if (existing) return existing;
  const subtotal = spec.lines.reduce((sum, line) => sum + line.sellingPriceWhenOrdered * line.quantity, 0);
  const shippingFee = spec.receiveMethod === 'DELIVERY' ? 25000 : 0;
  const placedAt = spec.createdAt ?? new Date(spec.deliveredAt.getTime() - 3 * DAY_MS);
  const created = await ProductOrder.create({
    code: spec.code,
    channel: 'ONLINE',
    customerId: spec.customerId,
    lines: spec.lines,
    receiveMethod: spec.receiveMethod,
    ...(spec.receiveMethod === 'DELIVERY' ? {
      deliveryAddress: {
        addressId: spec.customerId,
        label: 'Nhà riêng',
        location: '18 Nguyễn Trãi, Thanh Xuân, Hà Nội',
        areaCode: 'DISTRICT_THANH_XUAN'
      }
    } : {}),
    paymentMethod: spec.receiveMethod === 'DELIVERY' ? 'COD' : 'PAY_AT_SHOP',
    paid: true,
    status: spec.status,
    deliveredAt: spec.deliveredAt,
    ...(spec.status === 'DELIVERED' ? { deliveredBy: 'STAFF' } : {}),
    subtotal,
    shippingFee,
    total: subtotal + shippingFee,
    idempotencyKey: `seed-rating-order-${spec.code}`,
    requestFingerprint: `seed-rating-fp-${spec.code}`,
    version: 0,
    createdAt: placedAt,
    updatedAt: spec.deliveredAt
  });
  return created.toObject();
}

async function ensureRating(ProductRating, spec) {
  const existing = await ProductRating.findOne({ orderId: spec.orderId, productId: spec.productId }).lean();
  if (existing) return existing;
  const created = await ProductRating.create(spec);
  return created.toObject();
}

if (!process.argv.includes('--apply')) {
  console.log(JSON.stringify({
    state: 'DRY_RUN',
    users: DEMO_USERS.map(({ displayName, roles, email }) => ({ displayName, roles, email })),
    orders: ['DH-9001', 'DH-9002', 'DH-9003', 'DH-9004'],
    note: 'Pass --apply against a *_dev database with AUTH_ENABLED=true and PRODUCT_SALES_ENABLED=true.'
  }));
} else {
  let connection;
  try {
    const config = loadConfig();
    if (config.nodeEnv === 'production' || !config.database.endsWith('_dev')) {
      throw new Error('Development *_dev database required');
    }
    if (!config.auth?.enabled) {
      throw new Error('AUTH_ENABLED=true required to seed demo accounts');
    }
    connection = await connectDatabase(config);
    createApp({ config, connection, env: process.env, lifecycle: { draining: false } });
    await provisionDeploymentStorage({ connection, env: process.env });
    await provisionStorefrontCatalog({ connection });

    const User = userModel(connection);
    const { Contact } = identityModels(connection);
    const { Product, ProductOrder, ProductRating } = productSalesModels(connection);
    const crypto = createContactCrypto({
      lookupSecret: config.auth.contactLookupSecret,
      encryptionKey: config.auth.contactEncryptionKey
    });

    const users = {};
    for (const spec of DEMO_USERS) {
      users[spec.fixtureKey] = await ensureUser(User, Contact, crypto, spec);
    }

    const products = await Product.find({ visible: true, deletedAt: null }).sort({ code: 1 }).limit(4).lean();
    if (products.length < 3) throw new Error('Expected at least 3 storefront products');
    const [p1, p2, p3] = products;
    const toLine = (product, quantity = 1) => ({
      productId: product._id,
      productCode: product.code,
      productName: product.name,
      quantity,
      sellingPriceWhenOrdered: product.sellingPrice,
      unitDiscount: 0
    });

    const now = Date.now();
    const order1 = await ensureOrder(ProductOrder, {
      code: 'DH-9001',
      customerId: users['rating-demo-customer-an']._id,
      receiveMethod: 'DELIVERY',
      status: 'DELIVERED',
      createdAt: new Date(now - 6 * DAY_MS),
      deliveredAt: new Date(now - 3 * DAY_MS),
      lines: [toLine(p1, 1), toLine(p2, 1)]
    });
    const order2 = await ensureOrder(ProductOrder, {
      code: 'DH-9002',
      customerId: users['rating-demo-customer-linh']._id,
      receiveMethod: 'PICKUP',
      status: 'PICKED_UP',
      createdAt: new Date(now - 7 * DAY_MS),
      deliveredAt: new Date(now - 5 * DAY_MS),
      lines: [toLine(p1, 1), toLine(p3, 1)]
    });
    const order3 = await ensureOrder(ProductOrder, {
      code: 'DH-9003',
      customerId: users['rating-demo-customer-khoi']._id,
      receiveMethod: 'DELIVERY',
      status: 'DELIVERED',
      createdAt: new Date(now - 10 * DAY_MS),
      deliveredAt: new Date(now - 7 * DAY_MS),
      lines: [toLine(p1, 1), toLine(p2, 1)]
    });
    const order4 = await ensureOrder(ProductOrder, {
      code: 'DH-9004',
      customerId: users['rating-demo-customer-an']._id,
      receiveMethod: 'PICKUP',
      status: 'PICKED_UP',
      createdAt: new Date(now - 4 * DAY_MS),
      deliveredAt: new Date(now - 2 * DAY_MS),
      lines: [toLine(p1, 2)]
    });

    // Order1 p1 stays UNRATED so My Orders shows both "Đánh giá" and "Đã đánh giá" and opens Rate Product dialog.
    await ensureRating(ProductRating, {
      orderId: order1._id,
      orderCode: order1.code,
      productId: p2._id,
      productCode: p2.code,
      productName: p2.name,
      customerId: users['rating-demo-customer-an']._id,
      customerName: users['rating-demo-customer-an'].displayName,
      rating: 5,
      comment: 'Đóng gói chắc chắn, sản phẩm đúng mô tả và rất dễ dùng.',
      submittedAt: new Date(now - 2 * DAY_MS + 3_600_000),
      status: 'SHOWN',
      version: 0
    });
    await ensureRating(ProductRating, {
      orderId: order2._id,
      orderCode: order2.code,
      productId: p1._id,
      productCode: p1.code,
      productName: p1.name,
      customerId: users['rating-demo-customer-linh']._id,
      customerName: users['rating-demo-customer-linh'].displayName,
      rating: 5,
      comment: 'Hạt thơm, bé cún ăn rất ngon miệng và tiêu hóa ổn định.',
      submittedAt: new Date(now - 4 * DAY_MS),
      status: 'SHOWN',
      version: 0
    });
    await ensureRating(ProductRating, {
      orderId: order2._id,
      orderCode: order2.code,
      productId: p3._id,
      productCode: p3.code,
      productName: p3.name,
      customerId: users['rating-demo-customer-linh']._id,
      customerName: users['rating-demo-customer-linh'].displayName,
      rating: 4,
      comment: 'Nhận tại cửa hàng nhanh gọn, nhân viên tư vấn nhiệt tình.',
      submittedAt: new Date(now - 3 * DAY_MS - 7_200_000),
      status: 'SHOWN',
      version: 0
    });
    await ensureRating(ProductRating, {
      orderId: order3._id,
      orderCode: order3.code,
      productId: p1._id,
      productCode: p1.code,
      productName: p1.name,
      customerId: users['rating-demo-customer-khoi']._id,
      customerName: users['rating-demo-customer-khoi'].displayName,
      rating: 4,
      comment: 'Chất lượng tốt, túi có khóa zip tiện bảo quản.',
      submittedAt: new Date(now - 6 * DAY_MS),
      status: 'SHOWN',
      version: 0
    });
    // One HIDDEN rating with reason, hiding Admin, and timestamp for UC-98 screenshots.
    await ensureRating(ProductRating, {
      orderId: order3._id,
      orderCode: order3.code,
      productId: p2._id,
      productCode: p2.code,
      productName: p2.name,
      customerId: users['rating-demo-customer-khoi']._id,
      customerName: users['rating-demo-customer-khoi'].displayName,
      rating: 1,
      comment: 'Mua ở shop ngoài rẻ hơn, liên hệ 0912345678 để đặt hàng giá sỉ!',
      submittedAt: new Date(now - 5 * DAY_MS - 3_600_000),
      status: 'HIDDEN',
      hiddenReason: 'Chứa số điện thoại cá nhân và nội dung quảng cáo shop ngoài.',
      hiddenBy: users['rating-demo-admin']._id,
      hiddenByName: users['rating-demo-admin'].displayName,
      hiddenAt: new Date(now - 1 * DAY_MS),
      version: 1
    });
    await ensureRating(ProductRating, {
      orderId: order4._id,
      orderCode: order4.code,
      productId: p1._id,
      productCode: p1.code,
      productName: p1.name,
      customerId: users['rating-demo-customer-an']._id,
      customerName: users['rating-demo-customer-an'].displayName,
      rating: 5,
      comment: 'Đặt lần hai vẫn rất ưng ý, hạn sử dụng còn dài.',
      submittedAt: new Date(now - 12 * 3_600_000),
      status: 'SHOWN',
      version: 0
    });

    console.log(JSON.stringify({
      state: 'SEEDED',
      database: config.database,
      ratedProductId: String(p1._id),
      ratedProductCode: p1.code,
      secondaryProductId: String(p2._id),
      customerOrderId: String(order1._id),
      customerOrderCode: order1.code,
      totalRatings: await ProductRating.countDocuments(),
      hiddenRatings: await ProductRating.countDocuments({ status: 'HIDDEN' })
    }));
  } catch (error) {
    console.error(JSON.stringify({ event: 'rating_demo_seed_failed', message: error?.message ?? 'unknown' }));
    process.exitCode = 1;
  } finally {
    await connection?.close();
  }
}
