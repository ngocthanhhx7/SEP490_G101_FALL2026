import { applicationReference } from './application-reference.js';

export function createSitterApplicationCodeService({ Applicant, Counter }) {
  if (!Applicant || !Counter) throw new TypeError('Application code models are required');
  return {
    async nextCode() {
      const last = await Applicant.findOne({ referenceNumber: { $type: 'number' } })
        .select('referenceNumber').sort({ referenceNumber: -1 }).lean();
      const floor = last?.referenceNumber ?? 0;
      const next = () => Counter.findOneAndUpdate({ _id: 'sitter-application' },
        [{ $set: { value: { $add: [{ $max: [{ $ifNull: ['$value', 0] }, floor] }, 1] } } }],
        { upsert: true, returnDocument: 'after', updatePipeline: true });
      let counter;
      try { counter = await next(); }
      catch (error) {
        if (error?.code !== 11000) throw error;
        counter = await next();
      }
      return { number: counter.value, code: applicationReference(counter.value) };
    }
  };
}
