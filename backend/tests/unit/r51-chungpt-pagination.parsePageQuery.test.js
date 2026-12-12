import { expect, it } from '@jest/globals';
import { parsePageQuery } from '../../src/validators/pagination.validator.js';

const invalid = value => expect(() => parsePageQuery(value)).toThrow(expect.objectContaining({ code: 'VALIDATION_FAILED' }));

it('PAGE-IN-01-UTCID01 defaults missing page and limit', () => expect(parsePageQuery()).toEqual({ page: 1, limit: 20 }));
it('PAGE-IN-01-UTCID02 parses bounded decimal-digit strings', () => expect(parsePageQuery({ page: '100000', limit: '50' })).toEqual({ page: 100000, limit: 50 }));
it.each([
  ['PAGE-IN-01-UTCID03', { page: '0' }], ['PAGE-IN-01-UTCID04', { page: '1.5' }], ['PAGE-IN-01-UTCID05', { page: 1 }],
  ['PAGE-IN-01-UTCID06', { page: null }], ['PAGE-IN-01-UTCID07', { limit: '0' }], ['PAGE-IN-01-UTCID08', { limit: '51' }],
  ['PAGE-IN-01-UTCID09', { limit: ' 1' }], ['PAGE-IN-01-UTCID10', { limit: true }]
])('%s rejects a non-contract query value', (_id, query) => invalid(query));
it('PAGE-IN-01-UTCID11 honours a caller-provided default and maximum', () => {
  expect(parsePageQuery({}, { defaultLimit: 10, maxLimit: 25 })).toEqual({ page: 1, limit: 10 });
  expect(() => parsePageQuery({ limit: '26' }, { maxLimit: 25 })).toThrow(expect.objectContaining({ code: 'VALIDATION_FAILED' }));
});
it.each([['PAGE-IN-01-UTCID12', { page: undefined }]])('%s treats an explicit undefined value as omitted', (_id, query) => {
  expect(parsePageQuery(query)).toEqual({ page: 1, limit: 20 });
});

it('PAGE-IN-01-UTCID13 accepts 51 with caller maximum 100', () => expect(parsePageQuery({ limit: '51' }, { maxLimit: 100 })).toEqual({ page: 1, limit: 51 }));
