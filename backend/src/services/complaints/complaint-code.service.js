import { complaintCounterModel } from '../../models/finance-source.model.js';
import { vietnamDate } from '../../utils/vietnam-date.js';

export const COMPLAINT_CODE_PREFIX = 'KN-';

export function complaintCodeMonth(asOf) {
  const ymd = vietnamDate(asOf);
  return ymd.slice(2, 4) + ymd.slice(5, 7);
}

export function formatComplaintCode(yymm, sequence) {
  return `${COMPLAINT_CODE_PREFIX}${yymm}-${String(sequence).padStart(3, '0')}`;
}

// Allocated outside the complaint transaction, matching product-order and grooming code services:
// concurrent submissions never hit WriteConflict on the counter, and unique_complaint_code on `cases` is the last guard.
export function createComplaintCodeService({ connection }) {
  const ComplaintCounter = complaintCounterModel(connection);
  const cases = () => connection.db.collection('cases');

  async function existingMonthMax(yymm) {
    const [row] = await cases().aggregate([
      { $match: { kind: 'COMPLAINT', code: { $regex: `^${COMPLAINT_CODE_PREFIX}${yymm}-\\d{3,}$` } } },
      { $project: { seq: { $toInt: { $arrayElemAt: [{ $split: ['$code', '-'] }, 2] } } } },
      { $group: { _id: null, max: { $max: '$seq' } } }
    ], { maxTimeMS: 2000 }).toArray();
    return Number.isSafeInteger(row?.max) && row.max > 0 ? row.max : 0;
  }

  return Object.freeze({
    async nextCode(asOf) {
      const yymm = complaintCodeMonth(asOf);
      const counterId = `complaint-code:${yymm}`;
      const existing = await ComplaintCounter.findOneAndUpdate(
        { _id: counterId },
        { $inc: { value: 1 } },
        { returnDocument: 'after' }
      ).lean();
      if (existing) return formatComplaintCode(yymm, existing.value);

      const floor = await existingMonthMax(yymm);
      for (let attempt = 0; attempt < 5; attempt += 1) {
        try {
          const counter = await ComplaintCounter.findOneAndUpdate(
            { _id: counterId },
            [{ $set: { value: { $add: [{ $max: [{ $ifNull: ['$value', 0] }, floor] }, 1] } } }],
            { upsert: true, returnDocument: 'after', updatePipeline: true }
          ).lean();
          return formatComplaintCode(yymm, counter.value);
        } catch (error) {
          if (error?.code !== 11000 || attempt === 4) throw error;
          const next = await ComplaintCounter.findOneAndUpdate(
            { _id: counterId },
            { $inc: { value: 1 } },
            { returnDocument: 'after' }
          ).lean();
          if (next) return formatComplaintCode(yymm, next.value);
        }
      }
      throw new Error('Failed to allocate complaint code');
    }
  });
}
