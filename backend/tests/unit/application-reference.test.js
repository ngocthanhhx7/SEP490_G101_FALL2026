import { expect, test } from '@jest/globals';
import { applicationIdFromReference, applicationReference } from '../../src/services/applications/application-reference.js';

test('gives every ObjectId a stable, distinct fixed-width Admin reference', () => {
  expect(applicationReference('000000000000000000000000')).toBe('HS-0000000000000000000');
  const first = applicationReference('691a1b6a0000000000000001');
  const second = applicationReference('691a1b6a0000000000000002');
  expect(first).toMatch(/^HS-[0-9A-Z]{19}$/);
  expect(second).toMatch(/^HS-[0-9A-Z]{19}$/);
  expect(first).not.toBe(second);
  expect(applicationReference('691a1b6a0000000000000001')).toBe(first);
  expect(applicationIdFromReference(first)).toBe('691a1b6a0000000000000001');
  expect(applicationIdFromReference(first.toLowerCase())).toBe('691a1b6a0000000000000001');
  expect(applicationIdFromReference(applicationReference('ffffffffffffffffffffffff'))).toBe('ffffffffffffffffffffffff');
  expect(applicationIdFromReference('HS-ZZZZZZZZZZZZZZZZZZZ')).toBeNull();
  expect(applicationIdFromReference('HS-invalid')).toBeNull();
  expect(() => applicationReference('not-an-id')).toThrow(TypeError);
});
