import { Types } from 'mongoose';
import {
  GROOMING_PET_NOTE_PAGE_LIMIT, GROOMING_PET_NOTE_RECENT_LIMIT
} from '../../constants/grooming.js';

const oid = value => new Types.ObjectId(String(value));
const validId = value => typeof value === 'string' && /^[0-9a-f]{24}$/i.test(value);

export function formatGroomingNote(note) {
  return {
    text: note.text,
    kind: note.kind ?? 'NOTE',
    appointmentCode: note.appointmentCode ?? null,
    createdByName: note.createdByName ?? null,
    createdAt: note.createdAt instanceof Date ? note.createdAt.toISOString() : (note.createdAt ?? null)
  };
}

// Loads at most the latest N grooming notes plus total count directly in MongoDB via $slice/$size,
// avoiding transferring or sorting unbounded historical arrays in Node.js.
export async function loadRecentPetGroomingNotes(col, petRecordIds, { limit = GROOMING_PET_NOTE_RECENT_LIMIT } = {}) {
  const uniqueIds = [...new Set((petRecordIds ?? []).filter(Boolean).map(String))].filter(validId);
  if (!uniqueIds.length) return new Map();
  const rows = await col('pets').aggregate([
    { $match: { _id: { $in: uniqueIds.map(oid) } } },
    {
      $project: {
        recentNotes: { $slice: [{ $ifNull: ['$groomingNotes', []] }, -limit] },
        totalNotes: { $size: { $ifNull: ['$groomingNotes', []] } }
      }
    }
  ], { maxTimeMS: 2000 }).toArray();
  return new Map(rows.map(row => [
    String(row._id),
    {
      items: [...(Array.isArray(row.recentNotes) ? row.recentNotes : [])].reverse().map(formatGroomingNote),
      total: Number.isSafeInteger(row.totalNotes) ? row.totalNotes : 0
    }
  ]));
}

// Reads a single newest-first page from Pet.groomingNotes directly in MongoDB using bounded $slice.
export async function readPetGroomingNotesPage(col, petRecordId, {
  page = 1, limit = GROOMING_PET_NOTE_PAGE_LIMIT
} = {}) {
  if (!validId(String(petRecordId ?? ''))) return null;
  const skip = (page - 1) * limit;
  const rows = await col('pets').aggregate([
    { $match: { _id: oid(petRecordId) } },
    {
      $project: {
        total: { $size: { $ifNull: ['$groomingNotes', []] } },
        slice: {
          $let: {
            vars: {
              notes: { $ifNull: ['$groomingNotes', []] },
              total: { $size: { $ifNull: ['$groomingNotes', []] } }
            },
            in: {
              $let: {
                vars: {
                  end: { $max: [0, { $subtract: ['$$total', skip] }] },
                  start: { $max: [0, { $subtract: ['$$total', skip + limit] }] }
                },
                in: {
                  $cond: [
                    { $gt: ['$$end', '$$start'] },
                    { $slice: ['$$notes', '$$start', { $subtract: ['$$end', '$$start'] }] },
                    []
                  ]
                }
              }
            }
          }
        }
      }
    }
  ], { maxTimeMS: 2000 }).toArray();
  if (!rows.length) return null;
  const row = rows[0];
  const total = Number.isSafeInteger(row.total) ? row.total : 0;
  const items = [...(Array.isArray(row.slice) ? row.slice : [])].reverse().map(formatGroomingNote);
  return {
    items,
    page,
    limit,
    total,
    hasMore: skip + items.length < total
  };
}
