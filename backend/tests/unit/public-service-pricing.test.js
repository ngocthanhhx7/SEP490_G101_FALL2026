import { expect, test } from '@jest/globals';
import { demoPricingPolicy } from '../../src/constants/demo-service-catalog.js';
import { groomingSizePrices } from '../../src/services/pricing/public-service-pricing.service.js';

test('grooming reference prices preserve exact weight boundaries and exclude care traits and combo', () => {
  const service = { species: ['DOG', 'CAT'], details: { durationMinutes: 60 } };
  const policy = demoPricingPolicy({ billingMode: 'PER_VISIT', durationMinutes: 60 });
  const rows = groomingSizePrices(service, policy, { amountVnd: 100000, version: 1 });
  expect(rows.filter(row => row.species === 'DOG')).toEqual([
    { species: 'DOG', minKg: 0, maxKg: 5, minInclusive: false, maxInclusive: false, amountVnd: 100000 },
    { species: 'DOG', minKg: 5, maxKg: 15, minInclusive: true, maxInclusive: true, amountVnd: 110000 },
    { species: 'DOG', minKg: 15, maxKg: 25, minInclusive: false, maxInclusive: true, amountVnd: 120000 },
    { species: 'DOG', minKg: 25, maxKg: null, minInclusive: false, maxInclusive: false, amountVnd: 130000 }
  ]);
  expect(rows.filter(row => row.species === 'CAT').map(row => [row.maxKg, row.amountVnd])).toEqual([
    [4, 100000], [6, 110000], [8, 120000], [null, 130000]
  ]);
});

test('breed-dependent prices require an actual pet instead of displaying an invented size price', () => {
  const policy = demoPricingPolicy({ billingMode: 'PER_VISIT', durationMinutes: 60 });
  policy.rules.find(rule => rule.exclusiveGroup === 'WEIGHT').when.breedCodes = ['synthetic-breed'];
  expect(groomingSizePrices({ species: ['DOG'], details: { durationMinutes: 60 } }, policy, { amountVnd: 100000 })).toBeNull();
});
