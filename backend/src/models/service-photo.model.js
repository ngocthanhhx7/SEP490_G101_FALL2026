import { oid, integer, registerModels } from './model-definitions.js';

export function servicePhotoModels(connection) {
  return registerModels(connection, {
    ServicePhoto: {
      fields: {
        serviceId: { type: oid, required: true },
        digest: { type: String, required: true, match: /^[a-f0-9]{64}$/ },
        content: { type: Buffer, required: true, select: false },
        byteLength: { ...integer(1, 1024 * 1024), required: true },
        width: { ...integer(1, 1600), required: true },
        height: { ...integer(1, 1600), required: true },
        uploadedBy: { type: oid, required: true },
        createdAt: { type: Date, required: true }
      },
      indexes: [[{ serviceId: 1, digest: 1 }, { unique: true }]]
    }
  });
}
