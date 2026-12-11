import { readFileSync } from 'node:fs';
import { extname, resolve } from 'node:path';
import { Types } from 'mongoose';
import { serviceModel } from '../models/service.model.js';
import { servicePhotoModels } from '../models/service-photo.model.js';
import { SERVICE_PHOTO_LIMITS, SERVICE_PHOTO_ROLES } from '../constants/service-photos.js';
import { encodeServicePhoto } from './service-photo.service.js';

const SYSTEM_UPLOADER_ID = new Types.ObjectId('000000000000000000000001');
const MIME_BY_EXT = {
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg'
};

function normalizePhotos(list) {
  return (list ?? []).map((entry) => ({
    url: entry.url,
    ...(entry.alt ? { alt: entry.alt } : {}),
    role: entry.role,
    ...(entry.position ? { position: entry.position } : {})
  }));
}

export async function provisionServicePhotos({
  connection,
  assetDir,
  manifest,
  clock = Date.now
}) {
  if (!connection?.db) throw new TypeError('Database connection is required');
  if (!manifest?.services || typeof manifest.services !== 'object') {
    throw new TypeError('Invalid service photo manifest');
  }
  const Service = serviceModel(connection);
  const { ServicePhoto } = servicePhotoModels(connection);
  await ServicePhoto.createCollection();
  await ServicePhoto.createIndexes();

  const adminRow = await connection.db
    .collection('users')
    .findOne({ roles: 'ADMIN' }, { projection: { _id: 1 } });
  const uploadedBy = adminRow?._id ?? SYSTEM_UPLOADER_ID;

  const encodedCache = new Map();
  const entries = Object.entries(manifest.services);
  for (const [code, items] of entries) {
    if (!Array.isArray(items) || items.length > SERVICE_PHOTO_LIMITS.maxPhotos) {
      throw new Error(`Invalid photo list for service ${code}`);
    }
    for (const item of items) {
      if (!SERVICE_PHOTO_ROLES.includes(item.role)) {
        throw new Error(`Invalid role ${item.role} for service ${code}`);
      }
      if (!encodedCache.has(item.file)) {
        const ext = extname(item.file).toLowerCase();
        const contentType = MIME_BY_EXT[ext];
        if (!contentType) throw new Error(`Unsupported file type: ${item.file}`);
        const raw = readFileSync(resolve(assetDir, item.file));
        encodedCache.set(item.file, await encodeServicePhoto(raw, contentType));
      }
    }
  }

  const codes = entries.map(([code]) => code);
  const services = await Service.find({ code: { $in: codes } })
    .select('_id code photos photosVersion')
    .lean();
  const byCode = new Map(services.map((service) => [service.code, service]));
  const missingCodes = codes.filter((code) => !byCode.has(code));

  let updatedServices = 0;
  let unchangedServices = 0;
  const now = new Date(clock());

  for (const [code, items] of entries) {
    const service = byCode.get(code);
    if (!service) continue;
    const seenDigests = [];
    const targetPhotos = [];

    for (const item of items) {
      const encoded = encodedCache.get(item.file);
      seenDigests.push(encoded.digest);
      await ServicePhoto.updateOne(
        { serviceId: service._id, digest: encoded.digest },
        { $setOnInsert: { ...encoded, uploadedBy, createdAt: now } },
        { upsert: true }
      );
      targetPhotos.push({
        url: `/api/v1/services/${service._id}/photos/${encoded.digest}`,
        ...(item.alt ? { alt: item.alt } : {}),
        role: item.role,
        ...(item.position ? { position: item.position } : {})
      });
    }

    const currentNormalized = normalizePhotos(service.photos);
    const targetNormalized = normalizePhotos(targetPhotos);
    if (JSON.stringify(currentNormalized) !== JSON.stringify(targetNormalized)) {
      await Service.updateOne(
        { _id: service._id },
        { $set: { photos: targetNormalized }, $inc: { photosVersion: 1 } }
      );
      updatedServices += 1;
    } else {
      unchangedServices += 1;
    }

    await ServicePhoto.deleteMany({
      serviceId: service._id,
      digest: { $nin: seenDigests }
    });
  }

  const totalPhotoBlobs = await ServicePhoto.countDocuments();
  return {
    state: 'PROVISIONED',
    matchedServices: services.length,
    missingCodes,
    updatedServices,
    unchangedServices,
    uniqueEncodedFiles: encodedCache.size,
    totalPhotoBlobs
  };
}
