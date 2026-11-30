import { AppError } from '../utils/app-error.js';

export function accessNoteAuditQuery(query) {
  const { visitId, cursor, limit = '25' } = query;
  const objectId = value => typeof value === 'string' && /^[a-f0-9]{24}$/i.test(value);
  if (Object.keys(query).some(key => !['visitId', 'cursor', 'limit'].includes(key))
    || (visitId !== undefined && !objectId(visitId))
    || (cursor !== undefined && !objectId(cursor))
    || typeof limit !== 'string' || !/^(?:[1-9]|[1-4][0-9]|50)$/.test(limit)) {
    throw new AppError(422, 'VALIDATION_FAILED', 'Invalid access note audit filter');
  }
  return { visitId: visitId?.toLowerCase(), cursor, limit: Number(limit) };
}
