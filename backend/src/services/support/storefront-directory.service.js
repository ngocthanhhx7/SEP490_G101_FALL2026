import { AppError } from '../../utils/app-error.js';

const id = 'public';

export function createStorefrontDirectory({ Model, clock = Date.now }) {
  async function current() {
    return Model?.findById(id).select('version contacts branches updatedAt').maxTimeMS(2000).lean();
  }

  function publicView(record) {
    return { contacts: record?.contacts ?? {}, branches: record?.branches ?? [] };
  }

  function adminView(record) {
    return { ...publicView(record), version: record?.version ?? 0, updatedAt: record?.updatedAt ?? null };
  }

  return {
    readPublic: async () => publicView(await current()),
    readAdmin: async () => adminView(await current()),
    async save({ expectedVersion, contacts, branches }, userId) {
      try {
        const updated = await Model.findOneAndUpdate(
          { _id: id, version: expectedVersion },
          { $set: { version: expectedVersion + 1, contacts, branches, updatedBy: userId, updatedAt: new Date(clock()) } },
          { returnDocument: 'after', upsert: expectedVersion === 0, runValidators: true, maxTimeMS: 2000, writeConcern: { w: 'majority' } }
        ).lean();
        if (updated) return adminView(updated);
      } catch (error) {
        if (error.code !== 11000) throw error;
      }
      throw new AppError(409, 'VERSION_CONFLICT', 'Storefront directory was updated by another session');
    }
  };
}
