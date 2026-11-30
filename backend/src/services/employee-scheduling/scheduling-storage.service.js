import { employeeSchedulingModels } from '../../models/employee-scheduling.model.js';
import { AppError } from '../../utils/app-error.js';

export const schedulingSourceIndexes = [
  ['visits', { sitterId: 1, state: 1, startAt: 1, endAt: 1 }],
  ['visits', { state: 1, startAt: 1, _id: 1 }],
  ['visits', { state: 1, endAt: 1, _id: 1 }],
  ['visits', { startAt: 1, _id: 1 }],
  ['bookings', { carePlanState: 1, createdAt: 1, _id: 1 }]
];

export async function provisionEmployeeScheduling(connection) {
  for (const model of Object.values(employeeSchedulingModels(connection))) {
    await model.createCollection();
    await model.createIndexes();
  }
  for (const [name, keys] of schedulingSourceIndexes) await connection.db.collection(name).createIndex(keys);
}
export async function assertEmployeeSchedulingStorage(connection) {
  const names = new Set((await connection.db.listCollections({}, { nameOnly: true }).toArray()).map(row => row.name));
  // UC-79's new collection is provisioned with scheduling but should not block unrelated commands.
  for (const [name, model] of Object.entries(employeeSchedulingModels(connection))) {
    if (name === 'EmployeeDayOffRequest') continue;
    if (!names.has(model.collection.name)) throw new AppError(409, 'SCHEDULING_STORAGE_NOT_READY', 'Provision employee scheduling storage first');
    const indexes = await model.collection.listIndexes().toArray();
    if (model.schema.indexes().some(([key, options]) => options.unique && !indexes.some(row => row.unique && JSON.stringify(row.key) === JSON.stringify(key))))
      throw new AppError(409, 'SCHEDULING_STORAGE_NOT_READY', 'Provision employee scheduling indexes first');
    if (model.schema.indexes().some(([key, options]) => options.expireAfterSeconds !== undefined &&
      !indexes.some(row => row.expireAfterSeconds === options.expireAfterSeconds && JSON.stringify(row.key) === JSON.stringify(key))))
      throw new AppError(409, 'SCHEDULING_STORAGE_NOT_READY', 'Provision employee location retention index first');
  }
}
