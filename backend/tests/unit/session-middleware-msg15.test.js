import { describe, expect, jest, test } from '@jest/globals';
import { requireGuestOrCustomer, requireGuestOrRoles, requireRoles } from '../../src/middlewares/session.js';

const MSG15 = 'You do not have permission to open this page.';

describe('session middleware MSG15 responses', () => {
  test.each(['STAFF', 'ADMIN', 'PET_SITTER', 'SALE_STAFF'])(
    'requireGuestOrCustomer rejects %s with 403 FORBIDDEN and MSG15',
    async (role) => {
      const middleware = requireGuestOrCustomer({
        authenticate: jest.fn(async () => ({ userId: 'u1', roles: [role], state: 'ACTIVE' }))
      });
      const next = jest.fn();
      await expect(middleware({}, {}, next)).rejects.toMatchObject({
        status: 403,
        code: 'FORBIDDEN',
        message: MSG15
      });
      expect(next).not.toHaveBeenCalled();
    }
  );

  test('requireGuestOrCustomer allows guests and customers', async () => {
    const guestMw = requireGuestOrCustomer({ authenticate: jest.fn(async () => null) });
    const customerMw = requireGuestOrCustomer({
      authenticate: jest.fn(async () => ({ userId: 'u2', roles: ['CUSTOMER'], state: 'ACTIVE' }))
    });
    const nextGuest = jest.fn();
    const nextCustomer = jest.fn();
    await guestMw({}, {}, nextGuest);
    await customerMw({}, {}, nextCustomer);
    expect(nextGuest).toHaveBeenCalledWith();
    expect(nextCustomer).toHaveBeenCalledWith();
  });

  test.each(['STAFF', 'SALE_STAFF', 'ADMIN'])(
    'requireGuestOrRoles(CUSTOMER, PET_SITTER) rejects %s with 403 FORBIDDEN and MSG15',
    async (role) => {
      const middleware = requireGuestOrRoles(
        { authenticate: jest.fn(async () => ({ userId: 'u4', roles: [role], state: 'ACTIVE' })) },
        'CUSTOMER',
        'PET_SITTER'
      );
      const next = jest.fn();
      await expect(middleware({}, {}, next)).rejects.toMatchObject({
        status: 403,
        code: 'FORBIDDEN',
        message: MSG15
      });
      expect(next).not.toHaveBeenCalled();
    }
  );

  test.each([null, 'CUSTOMER', 'PET_SITTER'])(
    'requireGuestOrRoles(CUSTOMER, PET_SITTER) allows %s',
    async (role) => {
      const middleware = requireGuestOrRoles(
        { authenticate: jest.fn(async () => (role ? { userId: 'u5', roles: [role], state: 'ACTIVE' } : null)) },
        'CUSTOMER',
        'PET_SITTER'
      );
      const next = jest.fn();
      await middleware({}, {}, next);
      expect(next).toHaveBeenCalledWith();
    }
  );

  test('requireRoles rejects non-matching role with 403 FORBIDDEN and MSG15', () => {
    const middleware = requireRoles('ADMIN');
    const next = jest.fn();
    middleware({ auth: { userId: 'u3', roles: ['STAFF'], state: 'ACTIVE' } }, {}, next);
    expect(next).toHaveBeenCalledTimes(1);
    expect(next.mock.calls[0][0]).toMatchObject({
      status: 403,
      code: 'FORBIDDEN',
      message: MSG15
    });
  });
});
