import { INITIAL_CUSTOMER_TIER_POLICY } from '../config/customer-tier-policy.js';
import { CUSTOMER_TIER_COLLECTIONS, CUSTOMER_TIER_LEASE_ID, customerTierResultIndexes } from '../models/customer-tier.model.js';

export async function provisionCustomerTierStorage(connection) {
  const db = connection.db;
  for (const name of Object.values(CUSTOMER_TIER_COLLECTIONS)) {
    if (!(await db.listCollections({ name }, { nameOnly: true }).hasNext())) await db.createCollection(name);
  }
  const results = db.collection(CUSTOMER_TIER_COLLECTIONS.results);
  for (const [key, options] of customerTierResultIndexes) await results.createIndex(key, options);
  await db.collection(CUSTOMER_TIER_COLLECTIONS.policies).updateOne({ _id: 'current' },
    { $setOnInsert: INITIAL_CUSTOMER_TIER_POLICY }, { upsert: true });
  await db.collection(CUSTOMER_TIER_COLLECTIONS.runs).updateOne({ _id: CUSTOMER_TIER_LEASE_ID },
    { $setOnInsert: { token: null, fence: 0, expiresAt: new Date(0) } }, { upsert: true });
}
