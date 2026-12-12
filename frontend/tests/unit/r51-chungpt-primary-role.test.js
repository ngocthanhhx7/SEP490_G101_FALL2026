import { describe, expect, it } from '@jest/globals';
import { primaryRole } from '../../src/utils/role-access.js';

describe('FE-ROLE-01 primaryRole', () => {
  it.each([
    ['FE-ROLE-01-UTCID01', { roles: ['ADMIN'] }, 'ADMIN'],
    ['FE-ROLE-01-UTCID02', { roles: ['STAFF'] }, 'STAFF'],
    ['FE-ROLE-01-UTCID03', { roles: ['PET_SITTER'] }, 'PET_SITTER'],
    ['FE-ROLE-01-UTCID04', { roles: ['CUSTOMER'] }, 'CUSTOMER'],
    ['FE-ROLE-01-UTCID05', { role: 'STAFF' }, 'STAFF']
  ])('%s returns the sole supported role', (_id, user, expected) => {
    // Arrange

    // Act
    const result = primaryRole(user);

    // Assert
    expect(result).toBe(expected);
  });

  it.each([
    ['FE-ROLE-01-UTCID06', null],
    ['FE-ROLE-01-UTCID07', { roles: [] }],
    ['FE-ROLE-01-UTCID08', { roles: ['CUSTOMER', 'STAFF'] }],
    ['FE-ROLE-01-UTCID09', { roles: ['ROOT'] }]
  ])('%s rejects a missing, mixed, or unknown role set', (_id, user) => {
    // Arrange

    // Act
    const result = primaryRole(user);

    // Assert
    expect(result).toBeUndefined();
  });
});
