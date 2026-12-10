import { describe, expect, test } from '@jest/globals';
import { handoverConfirmationInput } from '../../src/validators/visit-handover.validator.js';

describe('visit-handover.validator (IT-N16 / IT-FE13-UC41-05)', () => {
  test('returns Vietnamese MSG01 fieldErrors.acknowledged when acknowledged is false', () => {
    let caught = null;
    try {
      handoverConfirmationInput(
        { expectedVersion: 1, careVersion: 'a'.repeat(64), acknowledged: false },
        'handover-key-12345678'
      );
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({
      status: 422,
      code: 'VALIDATION_FAILED',
      message: 'Trường này là bắt buộc.',
      details: {
        messageCode: 'MSG01',
        fieldErrors: { acknowledged: 'Trường này là bắt buộc.' }
      }
    });
  });

  test('accepts valid acknowledged handover confirmation payload', () => {
    const payload = { expectedVersion: 2, careVersion: 'b'.repeat(64), acknowledged: true };
    expect(handoverConfirmationInput(payload, 'handover-key-12345678')).toEqual(payload);
  });
});
