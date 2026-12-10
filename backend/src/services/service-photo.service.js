import { createHash } from 'node:crypto';
import { Types } from 'mongoose';
import sharp from 'sharp';
import { serviceModel } from '../models/service.model.js';
import { serviceVersionModel } from '../models/service-version.model.js';
import { servicePolicyVersionModel } from '../models/service-policy-version.model.js';
import { servicePhotoModels } from '../models/service-photo.model.js';
import { SERVICE_PHOTO_LIMITS } from '../constants/service-photos.js';
import {
  invalidServicePhoto,
  parseServicePhotoAlt,
  parseServicePhotoDigest,
  parseServicePhotoIndex,
  parseServicePhotoPosition,
  parseServicePhotoRole,
  parseServicePhotoVersion,
  validateServicePhotoBody
} from '../validators/service-photo.validator.js';
import { AppError } from '../utils/app-error.js';
import { hasRole } from '../utils/roles.js';
import { createUnitOfWork } from './unit-of-work.service.js';

const processing = new WeakSet();
const photoUrlFor = (id, digest) => `/api/v1/services/${id}/photos/${digest}`;
const digestFromUrl = (id, url) => {
  const prefix = `/api/v1/services/${id}/photos/`;
  return typeof url === 'string' && url.startsWith(prefix) ? url.slice(prefix.length) : null;
};

function parseServiceId(value) {
  if (typeof value !== 'string' || !Types.ObjectId.isValid(value)) {
    throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Service not found');
  }
  return new Types.ObjectId(value);
}

function requireAdmin(actor) {
  if (!actor?.userId || !Types.ObjectId.isValid(actor.userId)) {
    throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
  }
  if (!hasRole(actor.roles, 'ADMIN')) {
    throw new AppError(403, 'FORBIDDEN', 'Action is not permitted');
  }
  return new Types.ObjectId(actor.userId);
}

function requireStaffOrAdmin(actor) {
  if (!actor?.userId) {
    throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
  }
  if (!hasRole(actor.roles, 'STAFF')) {
    throw new AppError(403, 'FORBIDDEN', 'Action is not permitted');
  }
}

export async function encodeServicePhoto(body, contentType) {
  validateServicePhotoBody(body, contentType);
  const source = sharp(body, {
    limitInputPixels: SERVICE_PHOTO_LIMITS.maxPixels,
    animated: false,
    failOn: 'warning'
  });
  const metadata = await source.metadata();
  const expected = { 'image/jpeg': 'jpeg', 'image/png': 'png', 'image/webp': 'webp' }[contentType];
  if (
    metadata.format !== expected ||
    (metadata.pages ?? 1) !== 1 ||
    !metadata.width ||
    !metadata.height ||
    metadata.width * metadata.height > SERVICE_PHOTO_LIMITS.maxPixels
  ) {
    throw invalidServicePhoto();
  }
  const result = await source
    .rotate()
    .resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 82 })
    .toBuffer({ resolveWithObject: true });
  if (result.data.length > SERVICE_PHOTO_LIMITS.maxStoredBytes) {
    throw invalidServicePhoto();
  }
  return {
    content: result.data,
    byteLength: result.data.length,
    width: result.info.width,
    height: result.info.height,
    digest: createHash('sha256').update(result.data).digest('hex')
  };
}

export function createServicePhotoService({ connection, clock = Date.now }) {
  const Service = serviceModel(connection);
  const ServiceVersion = serviceVersionModel(connection);
  const PolicyVersion = servicePolicyVersionModel(connection);
  const { ServicePhoto } = servicePhotoModels(connection);
  const unitOfWork = createUnitOfWork(connection);

  async function readService(id, session) {
    const service = await Service.findById(id).session(session ?? null).lean();
    if (!service) throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Service not found');
    return service;
  }

  async function change({
    actor,
    serviceId,
    version,
    index,
    role,
    alt,
    position,
    body,
    contentType,
    remove = false
  }) {
    const uploadedBy = requireAdmin(actor);
    const id = parseServiceId(serviceId);
    const seen = parseServicePhotoVersion(version);
    const slotIndex = index === undefined ? undefined : parseServicePhotoIndex(index);
    if (remove && slotIndex === undefined) {
      throw new AppError(422, 'VALIDATION_FAILED', 'A photo index is required');
    }
    const parsedRole = remove ? undefined : parseServicePhotoRole(role);
    const parsedAlt = remove ? undefined : parseServicePhotoAlt(alt);
    const parsedPosition = remove ? undefined : parseServicePhotoPosition(position);

    const current = await readService(id);
    if ((current.photosVersion ?? 0) !== seen) {
      throw new AppError(409, 'VERSION_CONFLICT', 'Service photos changed. Reload and try again.');
    }
    const currentPhotos = current.photos ?? [];
    if (slotIndex !== undefined && slotIndex >= currentPhotos.length) {
      throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Service photo not found');
    }
    if (!remove && slotIndex === undefined && currentPhotos.length >= SERVICE_PHOTO_LIMITS.maxPhotos) {
      throw new AppError(
        422,
        'SERVICE_PHOTO_LIMIT',
        `At most ${SERVICE_PHOTO_LIMITS.maxPhotos} photos per service`
      );
    }

    let image;
    if (!remove) {
      if (processing.has(connection)) throw new AppError(503, 'MEDIA_BUSY', 'Image processing is busy');
      processing.add(connection);
      try {
        image = await encodeServicePhoto(body, contentType);
      } catch (error) {
        if (error instanceof AppError) throw error;
        throw invalidServicePhoto();
      } finally {
        processing.delete(connection);
      }
    }

    return unitOfWork.run(async (session) => {
      const service = await readService(id, session);
      if ((service.photosVersion ?? 0) !== seen) {
        throw new AppError(409, 'VERSION_CONFLICT', 'Service photos changed. Reload and try again.');
      }
      const nextPhotos = [...(service.photos ?? [])].map((entry) => ({
        url: entry.url,
        ...(entry.alt ? { alt: entry.alt } : {}),
        role: entry.role,
        ...(entry.position ? { position: entry.position } : {})
      }));
      if (slotIndex !== undefined && slotIndex >= nextPhotos.length) {
        throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Service photo not found');
      }
      if (!remove && slotIndex === undefined && nextPhotos.length >= SERVICE_PHOTO_LIMITS.maxPhotos) {
        throw new AppError(
          422,
          'SERVICE_PHOTO_LIMIT',
          `At most ${SERVICE_PHOTO_LIMITS.maxPhotos} photos per service`
        );
      }

      if (remove) {
        nextPhotos.splice(slotIndex, 1);
      } else {
        const url = photoUrlFor(id.toString(), image.digest);
        if (nextPhotos.some((entry, idx) => entry.url === url && idx !== slotIndex)) {
          throw new AppError(422, 'SERVICE_PHOTO_DUPLICATE', 'This photo is already on the service');
        }
        if (parsedRole === 'HERO') {
          for (let idx = 0; idx < nextPhotos.length; idx += 1) {
            if (idx !== slotIndex && nextPhotos[idx].role === 'HERO') {
              nextPhotos[idx] = { ...nextPhotos[idx], role: 'GALLERY' };
            }
          }
        }
        const entry = {
          url,
          role: parsedRole,
          ...(parsedAlt ? { alt: parsedAlt } : {}),
          ...(parsedPosition ? { position: parsedPosition } : {})
        };
        if (slotIndex === undefined) nextPhotos.push(entry);
        else nextPhotos[slotIndex] = entry;

        await ServicePhoto.updateOne(
          { serviceId: id, digest: image.digest },
          { $setOnInsert: { ...image, uploadedBy, createdAt: new Date(clock()) } },
          { upsert: true, session }
        );
      }

      const versionFilter =
        seen === 0
          ? { $or: [{ photosVersion: 0 }, { photosVersion: { $exists: false } }] }
          : { photosVersion: seen };
      const updated = await Service.findOneAndUpdate(
        { _id: id, ...versionFilter },
        { $set: { photos: nextPhotos }, $inc: { photosVersion: 1 } },
        { returnDocument: 'after', session }
      ).lean();
      if (!updated) {
        throw new AppError(409, 'VERSION_CONFLICT', 'Service photos changed. Reload and try again.');
      }

      const retained = nextPhotos
        .map((entry) => digestFromUrl(id.toString(), entry.url))
        .filter(Boolean);
      await ServicePhoto.deleteMany({ serviceId: id, digest: { $nin: retained } }, { session });

      return {
        serviceId: id.toString(),
        photosVersion: updated.photosVersion,
        photos: updated.photos ?? []
      };
    });
  }

  return Object.freeze({
    upload: (input) => change(input),
    remove: (input) => change({ ...input, remove: true }),
    async read({ actor, serviceId, digest, admin = false }) {
      if (admin) requireStaffOrAdmin(actor);
      const id = parseServiceId(serviceId);
      const hash = parseServicePhotoDigest(digest);
      const targetUrl = photoUrlFor(id.toString(), hash);
      const service = await Service.findOne({
        _id: id,
        'photos.url': targetUrl
      })
        .select('_id')
        .maxTimeMS(5000)
        .lean();
      if (!service) throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Image not found');
      if (!admin) {
        const at = new Date(clock());
        const [activeVersion, activePolicy] = await Promise.all([
          ServiceVersion.findOne({ serviceId: id, effectiveAt: { $lte: at } })
            .sort({ effectiveAt: -1 })
            .select('state')
            .maxTimeMS(2000)
            .lean(),
          PolicyVersion.findOne({ serviceId: id, effectiveAt: { $lte: at } })
            .sort({ effectiveAt: -1 })
            .select('state')
            .maxTimeMS(2000)
            .lean()
        ]);
        if (activeVersion?.state !== 'ACTIVE' || activePolicy?.state !== 'PUBLISHED') {
          throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Image not found');
        }
      }
      const image = await ServicePhoto.findOne({ serviceId: id, digest: hash })
        .select('+content byteLength')
        .maxTimeMS(5000)
        .lean();
      if (!image) throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Image not found');
      const body = Buffer.isBuffer(image.content) ? image.content : Buffer.from(image.content.buffer);
      if (body.length !== image.byteLength) {
        throw new AppError(503, 'SERVICE_PHOTO_UNAVAILABLE', 'Image is unavailable');
      }
      return body;
    }
  });
}
