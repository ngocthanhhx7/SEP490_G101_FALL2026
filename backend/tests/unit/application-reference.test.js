import { expect, test } from '@jest/globals';
import { applicationNumberFromReference, applicationReference } from '../../src/services/applications/application-reference.js';

test('formats a persisted sequence as a short, stable Admin reference', () => {
  expect(applicationReference(1)).toBe('HS-001');
  expect(applicationReference(9)).toBe('HS-009');
  expect(applicationReference(1000)).toBe('HS-1000');
  expect(applicationNumberFromReference('HS-001')).toBe(1);
  expect(applicationNumberFromReference('hs-1000')).toBe(1000);
  expect(applicationNumberFromReference('HS-0001')).toBeNull();
  expect(applicationNumberFromReference('HS-000')).toBeNull();
  expect(applicationNumberFromReference('HS-ZZZ')).toBeNull();
  expect(() => applicationReference(0)).toThrow(TypeError);
  expect(() => applicationReference(1.5)).toThrow(TypeError);
});
