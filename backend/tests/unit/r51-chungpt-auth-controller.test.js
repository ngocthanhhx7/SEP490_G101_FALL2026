import { afterEach, beforeEach, describe, expect, jest, it } from '@jest/globals';
import { createAuthController } from '../../src/controllers/auth.controller.js';

let consoleSpies;
beforeEach(() => {
  consoleSpies = ['log', 'info', 'warn', 'error', 'debug'].map(level => jest.spyOn(console, level).mockImplementation(() => {}));
});
afterEach(() => {
  try {
    for (const spy of consoleSpies) expect(spy).not.toHaveBeenCalled();
  } finally {
    jest.restoreAllMocks();
  }
});

const request = {
  auth: {
    userId: 'customer-1',
    sessionId: 'session-1',
    state: 'ACTIVE',
    roles: ['CUSTOMER']
  }
};

function createFixture({ secureCookies = true, smsRegistrationEnabled } = {}) {
  const revoke = jest.fn();
  const clearCookie = jest.fn();
  const setCookie = jest.fn();
  const sendStatus = jest.fn();

  const sessionService = { revoke, clearCookie, setCookie };
  const accountSettingsService = { listVerifiedContacts: jest.fn() };
  const otpService = { begin: jest.fn(), verify: jest.fn() };
  const response = {
    clearCookie,
    sendStatus,
    status: jest.fn(),
    json: jest.fn()
  };
  response.status.mockReturnValue(response);

  const controller = createAuthController({
    sessionService,
    accountSettingsService,
    otpService,
    secureCookies,
    smsRegistrationEnabled
  });

  return { controller, sessionService, accountSettingsService, otpService, response };
}

describe('AUTH-CTL-07 deleteSessionsCurrent', () => {
  it('AUTH-CTL-07-UTCID01 revokes the current session once before success', async () => {
    const { controller, sessionService, response } = createFixture();

    await controller.deleteSessionsCurrent(request, response);

    expect(sessionService.revoke).toHaveBeenCalledTimes(1);
    expect(sessionService.revoke).toHaveBeenCalledWith(request);
    expect(response.clearCookie).toHaveBeenCalled();
    expect(response.sendStatus).toHaveBeenCalledWith(204);
    expect(sessionService.revoke.mock.invocationCallOrder[0]).toBeLessThan(sessionService.clearCookie.mock.invocationCallOrder[0]);
    expect(sessionService.clearCookie.mock.invocationCallOrder[0]).toBeLessThan(response.sendStatus.mock.invocationCallOrder[0]);
  });

  it('AUTH-CTL-07-UTCID02 waits for session revocation before responding', async () => {
    const { controller, sessionService, response } = createFixture();
    let resolveRevoke;
    sessionService.revoke.mockReturnValue(new Promise(resolve => {
      resolveRevoke = resolve;
    }));
    const result = controller.deleteSessionsCurrent(request, response);

    await Promise.resolve();
    expect(response.clearCookie).not.toHaveBeenCalled();
    expect(response.sendStatus).not.toHaveBeenCalled();

    resolveRevoke();
    await result;
    expect(sessionService.clearCookie).toHaveBeenCalledTimes(1);
    expect(response.sendStatus).toHaveBeenCalledWith(204);
  });

  it('AUTH-CTL-07-UTCID03 clears the session cookie after revocation succeeds', async () => {
    const { controller, sessionService, response } = createFixture();

    await controller.deleteSessionsCurrent(request, response);

    expect(sessionService.clearCookie).toHaveBeenCalled();
    expect(sessionService.revoke.mock.invocationCallOrder[0]).toBeLessThan(sessionService.clearCookie.mock.invocationCallOrder[0]);
  });

  it('AUTH-CTL-07-UTCID04 clears the cookie with the configured options', async () => {
    const { controller, sessionService, response } = createFixture({ secureCookies: false });

    await controller.deleteSessionsCurrent(request, response);

    expect(sessionService.clearCookie).toHaveBeenCalledWith(response, { secure: false });
  });

  it('AUTH-CTL-07-UTCID05 returns HTTP 204 without a response body', async () => {
    const { controller, response } = createFixture();

    await controller.deleteSessionsCurrent(request, response);

    expect(response.sendStatus).toHaveBeenCalledWith(204);
    expect(response.status).not.toHaveBeenCalled();
    expect(response.json).not.toHaveBeenCalled();
  });

  it('AUTH-CTL-07-UTCID06 propagates a rejected session revocation error', async () => {
    const { controller, sessionService, response } = createFixture();
    const dependencyError = new Error('session store unavailable');
    sessionService.revoke.mockRejectedValueOnce(dependencyError);

    await expect(controller.deleteSessionsCurrent(request, response)).rejects.toBe(dependencyError);
    expect(response.clearCookie).not.toHaveBeenCalled();
    expect(response.sendStatus).not.toHaveBeenCalled();
  });

  it('AUTH-CTL-07-UTCID07 forwards the original dependency error unchanged', async () => {
    const { controller, sessionService, response } = createFixture();
    const dependencyError = Object.assign(new Error('revoke failed'), {
      code: 'SESSION_REVOKE_FAILED',
      status: 503
    });
    sessionService.revoke.mockRejectedValueOnce(dependencyError);

    await expect(controller.deleteSessionsCurrent(request, response)).rejects.toBe(dependencyError);
  });

  it('AUTH-CTL-07-UTCID08 does not clear the cookie when revocation fails', async () => {
    const { controller, sessionService, response } = createFixture();
    sessionService.revoke.mockRejectedValueOnce(new Error('revoke failed'));

    await expect(controller.deleteSessionsCurrent(request, response)).rejects.toThrow('revoke failed');
    expect(sessionService.clearCookie).not.toHaveBeenCalled();
  });

  it('AUTH-CTL-07-UTCID09 does not send HTTP 204 when revocation fails', async () => {
    const { controller, sessionService, response } = createFixture();
    sessionService.revoke.mockRejectedValueOnce(new Error('revoke failed'));

    await expect(controller.deleteSessionsCurrent(request, response)).rejects.toThrow();
    expect(response.sendStatus).not.toHaveBeenCalled();
  });

  it('AUTH-CTL-07-UTCID10 propagates a synchronous dependency error', async () => {
    const { controller, sessionService, response } = createFixture();
    const dependencyError = new Error('synchronous revoke failure');
    sessionService.revoke.mockImplementationOnce(() => {
      throw dependencyError;
    });

    await expect(controller.deleteSessionsCurrent(request, response)).rejects.toBe(dependencyError);
    expect(response.clearCookie).not.toHaveBeenCalled();
    expect(response.sendStatus).not.toHaveBeenCalled();
  });

  it('AUTH-CTL-07-UTCID11 preserves dependency error identity and properties', async () => {
    const { controller, sessionService, response } = createFixture();
    const dependencyError = Object.assign(new Error('preserve me'), {
      reason: 'database timeout',
      retryable: true
    });
    sessionService.revoke.mockRejectedValueOnce(dependencyError);

    await expect(controller.deleteSessionsCurrent(request, response)).rejects.toBe(dependencyError);
    expect(dependencyError).toMatchObject({
      message: 'preserve me',
      reason: 'database timeout',
      retryable: true
    });
  });

  it('AUTH-CTL-07-UTCID12 invokes no unrelated dependency ports', async () => {
    const { controller, sessionService, accountSettingsService, otpService, response } = createFixture();

    await controller.deleteSessionsCurrent(request, response);

    expect(sessionService.revoke).toHaveBeenCalledTimes(1);
    expect(sessionService.clearCookie).toHaveBeenCalledTimes(1);
    expect(accountSettingsService.listVerifiedContacts).not.toHaveBeenCalled();
    expect(otpService.begin).not.toHaveBeenCalled();
    expect(otpService.verify).not.toHaveBeenCalled();
  });
});

describe('AUTH-CTL-05 createMeContactChanges', () => {
  const emailBody = { channel: 'EMAIL', contact: 'new@example.test' };
  const phoneBody = { channel: 'PHONE', contact: '+84912345678' };
  const challenge = {
    challengeId: 'challenge-05',
    expiresInSeconds: 300,
    resendAfterSeconds: 60,
    maskedContact: 'n***@example.test'
  };

  function setup(body, auth = request.auth, requestId = 'request-05') {
    const { controller, otpService, response } = createFixture();
    const req = { auth, requestId, body };
    otpService.begin.mockResolvedValue(challenge);
    return { controller, otpService, response, req };
  }

  async function expectValidationError(controller, otpService, response, req, code = 'VALIDATION_FAILED') {
    await expect(
      controller.createMeContactChanges(req, response)
    ).rejects.toMatchObject({
      status: 422,
      code
    });
    expect(otpService.begin).not.toHaveBeenCalled();
    expect(response.status).not.toHaveBeenCalled();
    expect(response.json).not.toHaveBeenCalled();
  }

  it('AUTH-CTL-05-UTCID01 calls OTP service for a valid email contact', async () => {
    const { controller, otpService, response, req } = setup(emailBody);

    await controller.createMeContactChanges(req, response);

    expect(otpService.begin).toHaveBeenCalledWith(expect.objectContaining(emailBody));
  });

  it('AUTH-CTL-05-UTCID02 calls OTP service for a valid phone contact', async () => {
    const { controller, otpService, response, req } = setup(phoneBody);

    await controller.createMeContactChanges(req, response);

    expect(otpService.begin).toHaveBeenCalledWith(expect.objectContaining(phoneBody));
  });

  it('AUTH-CTL-05-UTCID03 rejects a request with missing channel', async () => {
    const { controller, otpService, response, req } = setup({ contact: emailBody.contact });

    await expectValidationError(controller, otpService, response, req);
  });

  it('AUTH-CTL-05-UTCID04 rejects a request with missing contact', async () => {
    const { controller, otpService, response, req } = setup({ channel: emailBody.channel });

    await expectValidationError(controller, otpService, response, req);
  });

  it('AUTH-CTL-05-UTCID05 rejects an unsupported channel', async () => {
    const { controller, otpService, response, req } = setup({
      channel: 'FAX',
      contact: 'new@example.test'
    });

    await expectValidationError(controller, otpService, response, req);
  });

  it('AUTH-CTL-05-UTCID06 rejects an empty contact with MSG01', async () => {
    const { controller, otpService, response, req } = setup({
      channel: 'EMAIL',
      contact: ''
    });

    await expectValidationError(controller, otpService, response, req, 'MSG01');
  });

  it('AUTH-CTL-05-UTCID07 rejects a null request body safely', async () => {
    const { controller, otpService, response, req } = setup(null);

    await expectValidationError(controller, otpService, response, req);
  });

  it('AUTH-CTL-05-UTCID08 rejects an array or primitive request body', async () => {
    for (const body of [[], ['EMAIL', 'new@example.test'], 'invalid']) {
      const { controller, otpService, response, req } = setup(body);

      await expectValidationError(controller, otpService, response, req);
    }
  });

  it('AUTH-CTL-05-UTCID09 passes the authenticated actor to OTP service', async () => {
    const { controller, otpService, response, req } = setup(emailBody);

    await controller.createMeContactChanges(req, response);

    expect(otpService.begin).toHaveBeenCalledWith(expect.objectContaining({ actor: req.auth }));
  });

  it('AUTH-CTL-05-UTCID10 passes CONTACT_CHANGE as the OTP purpose', async () => {
    const { controller, otpService, response, req } = setup(emailBody);

    await controller.createMeContactChanges(req, response);

    expect(otpService.begin).toHaveBeenCalledWith(expect.objectContaining({
      purpose: 'CONTACT_CHANGE'
    }));
  });

  it('AUTH-CTL-05-UTCID11 passes the exact contact and channel to OTP service', async () => {
    const { controller, otpService, response, req } = setup(emailBody);

    await controller.createMeContactChanges(req, response);

    expect(otpService.begin).toHaveBeenCalledWith(expect.objectContaining(emailBody));
  });

  it('AUTH-CTL-05-UTCID12 calls OTP service exactly once', async () => {
    const { controller, otpService, response, req } = setup(emailBody);

    await controller.createMeContactChanges(req, response);

    expect(otpService.begin).toHaveBeenCalledTimes(1);
  });

  it('AUTH-CTL-05-UTCID13 rejects a request when actor userId is missing', async () => {
    const { controller, otpService, response, req } = setup(emailBody, {
      ...request.auth,
      userId: undefined
    });

    await expectValidationError(controller, otpService, response, req);
  });

  it('AUTH-CTL-05-UTCID14 rejects a request when actor sessionId is missing', async () => {
    const { controller, otpService, response, req } = setup(emailBody, {
      ...request.auth,
      sessionId: undefined
    });

    await expectValidationError(controller, otpService, response, req);
  });

  it('AUTH-CTL-05-UTCID15 forwards a business error from OTP service', async () => {
    const { controller, otpService, response, req } = setup(emailBody);
    const error = Object.assign(new Error('contact already linked'), {
      status: 409,
      code: 'CONTACT_ALREADY_LINKED'
    });
    otpService.begin.mockRejectedValueOnce(error);

    await expect(controller.createMeContactChanges(req, response)).rejects.toBe(error);
  });

  it('AUTH-CTL-05-UTCID16 forwards a provider error from OTP service', async () => {
    const { controller, otpService, response, req } = setup(phoneBody);
    const error = Object.assign(new Error('provider unavailable'), {
      status: 503,
      code: 'SMS_UNAVAILABLE'
    });
    otpService.begin.mockRejectedValueOnce(error);

    await expect(controller.createMeContactChanges(req, response)).rejects.toBe(error);
  });

  it('AUTH-CTL-05-UTCID17 forwards an unexpected error from OTP service', async () => {
    const { controller, otpService, response, req } = setup(emailBody);
    const error = new Error('unexpected failure');
    otpService.begin.mockRejectedValueOnce(error);

    await expect(controller.createMeContactChanges(req, response)).rejects.toBe(error);
  });

  it('AUTH-CTL-05-UTCID18 returns HTTP 202 and the API challenge body', async () => {
    const { controller, otpService, response, req } = setup(emailBody, request.auth, 'request-18');

    await controller.createMeContactChanges(req, response);

    expect(response.status).toHaveBeenCalledWith(202);
    expect(response.json).toHaveBeenCalledWith(expect.objectContaining({
      data: challenge,
      meta: expect.objectContaining({ correlationId: 'request-18' })
    }));
    expect(otpService.begin).toHaveBeenCalledTimes(1);
  });

  it('AUTH-CTL-05-UTCID19 handles a challenge with a missing required field', async () => {
    const { controller, otpService, response, req } = setup(emailBody);
    otpService.begin.mockResolvedValueOnce({
      challengeId: challenge.challengeId,
      expiresInSeconds: challenge.expiresInSeconds,
      maskedContact: challenge.maskedContact
    });

    await controller.createMeContactChanges(req, response);

    expect(response.status).toHaveBeenCalledWith(202);
    expect(response.json).toHaveBeenCalledWith(expect.objectContaining({
      data: {
        challengeId: challenge.challengeId,
        expiresInSeconds: challenge.expiresInSeconds,
        resendAfterSeconds: undefined,
        maskedContact: challenge.maskedContact
      }
    }));
  });

  it('AUTH-CTL-05-UTCID20 returns all challenge information for a complete challenge', async () => {
    const { controller, response, req } = setup(emailBody);

    await controller.createMeContactChanges(req, response);

    expect(response.status).toHaveBeenCalledWith(202);
    expect(response.json).toHaveBeenCalledWith(expect.objectContaining({
      data: challenge
    }));
  });
});
