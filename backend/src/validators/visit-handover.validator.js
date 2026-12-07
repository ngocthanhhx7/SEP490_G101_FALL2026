import { AppError } from '../utils/app-error.js';
import { exact, fail, number } from './pet-care.validator.js';
import { schedulingKey } from './employee-scheduling.validator.js';

export function handoverConfirmationInput(body, key) {
  const fields = ['expectedVersion', 'careVersion', 'acknowledged'];
  exact(body, fields, fields);
  schedulingKey(key);
  number(body.expectedVersion, 0, Number.MAX_SAFE_INTEGER, true);
  if (body.acknowledged !== true) {
    throw new AppError(422, 'VALIDATION_FAILED', 'Trường này là bắt buộc.', {
      messageCode: 'MSG01',
      fieldErrors: { acknowledged: 'Trường này là bắt buộc.' }
    });
  }
  if (typeof body.careVersion !== 'string' || !/^[a-f0-9]{64}$/.test(body.careVersion)) {
    fail('VALIDATION_FAILED', 'Care snapshot version required');
  }
  return body;
}
