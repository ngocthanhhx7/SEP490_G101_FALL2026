export const CUSTOMER_TIERS = Object.freeze(['MEMBER', 'SILVER', 'GOLD']);

export const CUSTOMER_TIER_COLLECTIONS = Object.freeze({
  tiers: 'customer_tiers',
  policies: 'customer_tier_policies',
  runs: 'customer_tier_runs',
  results: 'customer_tier_results'
});

export const CUSTOMER_TIER_LEASE_ID = 'lease';

export const customerTierResultIndexes = [
  [{ runId: 1, customerId: 1 }, { unique: true, name: 'customer_tier_run_customer' }],
  [{ expiresAt: 1 }, { expireAfterSeconds: 0, name: 'customer_tier_result_expiry' }]
];
