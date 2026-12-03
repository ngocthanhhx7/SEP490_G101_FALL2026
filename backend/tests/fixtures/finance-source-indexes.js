import { financeSourceIndexes } from '../../src/services/settlements/source-provisioning.js';

export function provisionedFinanceIndexes(collectionName) {
  return [
    { name: '_id_', key: { _id: 1 } },
    ...financeSourceIndexes
      .filter(([name]) => name === collectionName)
      .map(([, key, options]) => ({ key, ...options }))
  ];
}
