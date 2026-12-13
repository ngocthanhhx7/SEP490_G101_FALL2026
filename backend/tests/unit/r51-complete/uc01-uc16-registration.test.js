import { describe, expect, it, jest } from '@jest/globals';
import { knownDefect } from './support/known-defect.js';
import { createRegistrationPolicyService } from '../../../src/services/registration-policy.service.js';
import { parseRegistrationName, validateRegistrationChallenge, validateRegistrationVerification } from '../../../src/validators/customer-registration.validator.js';
import { validateSitterApplicationFields } from '../../../src/validators/sitter-application-intake.validator.js';
import { createApplicationMailService } from '../../../src/services/applications/application-mail.service.js';

// R51 · UC-01 Register Account, UC-16 Submit Sitter Application. Expected results come from Report 3
// (II.1.1, II.2.1, III.5.1.1, GBR-25/27, MSG01/02/03/12/39). Synthetic contacts only.
const NOW = Date.parse('2026-12-12T03:00:00Z');
const fieldErrors = errors => expect.objectContaining({ status: 422, code: 'VALIDATION_FAILED', details: { fieldErrors: errors } });

describe('REG-POL-01 validateAndBuildReceipt', () => {
  const version = (slug, over = {}) => ({ slug, versionId: `${slug}-v2`, status: 'APPROVED', approvedBy: 'admin', sourceRef: 'ref', contentHash: 'hash',
    approvedAt: new Date('2026-11-01'), effectiveAt: new Date('2026-11-02'), expiresAt: null, ...over });
  const service = (over = {}) => {
    const rows = { terms: [version('terms', over)], privacy: [version('privacy')] };
    const PolicyVersion = { find: ({ slug }) => { const q = { sort: () => q, limit: () => q, session: () => q, lean: async () => rows[slug] }; return q; } };
    return createRegistrationPolicyService({ PolicyVersion, clock: () => NOW });
  };
  const current = { terms: 'terms-v2', privacy: 'privacy-v2' };
  it('REG-POL-01-UTCID01 records terms and privacy policy versions consented by customer', async () => {
    const receipts = await service().validateAndBuildReceipt({ policyVersions: current });
    expect(receipts).toEqual([expect.objectContaining({ slug: 'terms', versionId: 'terms-v2', consentedAt: new Date(NOW) }),
      expect.objectContaining({ slug: 'privacy', versionId: 'privacy-v2' })]);
  });
  it('REG-POL-01-UTCID02 rejects registration when consenting to an outdated policy version', async () => {
    await expect(service().validateAndBuildReceipt({ policyVersions: { ...current, terms: 'terms-v1' } })).rejects.toMatchObject({ status: 409, code: 'POLICY_NOT_AVAILABLE' });
  });
  it('REG-POL-01-UTCID03 rejects registration when only one of the two policies is consented', async () => {
    await expect(service().validateAndBuildReceipt({ policyVersions: { terms: 'terms-v2' } })).rejects.toMatchObject({ code: 'POLICY_NOT_AVAILABLE' });
  });
  it('REG-POL-01-UTCID04 accepts policy effective at registration time; rejects one effective 1 ms later', async () => {
    await expect(service({ effectiveAt: new Date(NOW) }).validateAndBuildReceipt({ policyVersions: current })).resolves.toHaveLength(2);
    await expect(service({ effectiveAt: new Date(NOW + 1) }).validateAndBuildReceipt({ policyVersions: current })).rejects.toMatchObject({ status: 409 });
  });
});

describe('REG-IN-01 parseRegistrationName', () => {
  it('REG-IN-01-UTCID01 combines family/middle name and given name while collapsing whitespace', () => {
    expect(parseRegistrationName({ familyAndMiddleName: ' Nguyễn  Văn ', givenName: ' An ' }))
      .toEqual({ value: { familyAndMiddleName: 'Nguyễn Văn', givenName: 'An', displayName: 'Nguyễn Văn An' } });
  });
  it('REG-IN-01-UTCID02 blank or whitespace-only given name returns MSG01 on givenName', () => {
    expect(parseRegistrationName({ familyAndMiddleName: 'Nguyễn', givenName: '   ' })).toEqual({ errors: { givenName: 'MSG01' } });
  });
  it.each(['An1', 'An@'])('REG-IN-01-UTCID03 given name with digits or symbols (%s) returns MSG12', givenName => {
    expect(parseRegistrationName({ familyAndMiddleName: 'Nguyễn', givenName })).toEqual({ errors: { givenName: 'MSG12' } });
  });
  it('REG-IN-01-UTCID04 full name of exactly 50 characters is accepted', () => {
    expect(parseRegistrationName({ familyAndMiddleName: 'A'.repeat(47), givenName: 'An' }).value.displayName).toHaveLength(50);
  });
  it('REG-IN-01-UTCID05 full name of 51 characters returns MSG12', () => {
    expect(parseRegistrationName({ familyAndMiddleName: 'A'.repeat(48), givenName: 'An' })).toEqual({ errors: { fullName: 'MSG12' } });
  });
});

describe('REG-IN-02 validateRegistrationChallenge', () => {
  const body = (over = {}) => ({ purpose: 'REGISTER', channel: 'EMAIL', contact: ' Khach@Example.test ', secondaryContact: { channel: 'PHONE', contact: '0912 345 678' }, ...over });
  it('REG-IN-02-UTCID01 accepts email and phone and targets selected verification channel', () => {
    expect(validateRegistrationChallenge(body())).toEqual({ channel: 'EMAIL', contact: 'khach@example.test', purpose: 'REGISTER',
      secondaryContact: { channel: 'PHONE', contact: '+84912345678' } });
  });
  it('REG-IN-02-UTCID02 invalid email returns MSG02 and invalid phone returns MSG03 together', () => {
    expect(() => validateRegistrationChallenge(body({ contact: 'khach@', secondaryContact: { channel: 'PHONE', contact: '123' } })))
      .toThrow(fieldErrors({ email: 'MSG02', phone: 'MSG03' }));
  });
  it('REG-IN-02-UTCID03 blank email returns MSG01', () => {
    expect(() => validateRegistrationChallenge(body({ contact: ' ' }))).toThrow(fieldErrors({ email: 'MSG01' }));
  });
  it.each(['091234567', '09123456789'])('REG-IN-02-UTCID04 9-digit or 11-digit phone number (%s) returns MSG03', contact => {
    expect(() => validateRegistrationChallenge(body({ secondaryContact: { channel: 'PHONE', contact } }))).toThrow(fieldErrors({ phone: 'MSG03' }));
  });
  const landline = () => validateRegistrationChallenge(body({ secondaryContact: { channel: 'PHONE', contact: '0212345678' } }));
  it('REG-IN-02-UTCID05 10-digit phone number starting with 0 is accepted per MSG03', knownDefect({
    report3: () => { expect(landline().secondaryContact.contact).toBe('+84212345678'); },
    current: () => { expect(landline).toThrow(fieldErrors({ phone: 'MSG03' })); }
  }));
});

describe('REG-IN-03 validateRegistrationVerification', () => {
  const body = (over = {}) => ({ purpose: 'REGISTER', challengeId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', channel: 'PHONE', contact: '0912345678',
    secondaryContact: { channel: 'EMAIL', contact: 'khach@example.test' }, code: '123456', familyAndMiddleName: 'Nguyễn Văn', givenName: 'An',
    birthDate: '1999-05-20', gender: 'FEMALE', policyVersions: { terms: 't', privacy: 'p' }, ...over });
  const verify = over => validateRegistrationVerification(body(over), { now: NOW });
  it('REG-IN-03-UTCID01 accepts complete name, birth date, gender, both contacts, OTP code, and policies', () => {
    expect(verify()).toMatchObject({ displayName: 'Nguyễn Văn An', birthDate: '1999-05-20', gender: 'FEMALE', contact: '+84912345678',
      secondaryContact: { channel: 'EMAIL', contact: 'khach@example.test' }, code: '123456' });
  });
  it('REG-IN-03-UTCID02 missing birth date and gender returns MSG01 on each field', () => {
    expect(() => verify({ birthDate: '', gender: undefined })).toThrow(fieldErrors({ birthDate: 'MSG01', gender: 'MSG01' }));
  });
  it('REG-IN-03-UTCID03 missing policy consent prevents completing registration', () => {
    expect(() => verify({ policyVersions: undefined })).toThrow(fieldErrors({ agreement: 'MSG01' }));
  });
  it.each(['12345', '1234567'])('REG-IN-03-UTCID04 OTP code not having 6 digits (%s) is rejected', code => {
    expect(() => verify({ code })).toThrow(fieldErrors({ code: 'OTP_FORMAT' }));
  });
  it('REG-IN-03-UTCID05 birth date today is accepted; tomorrow is rejected', () => {
    expect(verify({ birthDate: '2026-12-12' }).birthDate).toBe('2026-12-12');
    expect(() => verify({ birthDate: '2026-12-13' })).toThrow(fieldErrors({ birthDate: 'BIRTH_DATE_FUTURE' }));
  });
});

describe('APP-IN-01 validateSitterApplicationFields', () => {
  const body = (over = {}) => ({ familyAndMiddleName: 'Trần Thị', givenName: 'Bình', email: 'ungvien@example.test', phone: '0912345678', dateOfBirth: '2000-01-15', gender: 'Nữ',
    residence: 'Địa chỉ giả lập', identityNumber: '000000000000', identityIssuedOn: '2021-01-01', identityIssuedBy: 'Cơ quan giả lập', experience: 'Đã nuôi chó mèo 5 năm',
    requestedServices: ['Trông tại nhà'], workAreas: ['Khu vực A'], employmentType: 'FULL_TIME', ...over });
  const check = over => validateSitterApplicationFields(body(over), { now: NOW, dualContact: true });
  const wrong = fields => expect.objectContaining({ status: 422, details: { fieldErrors: Object.fromEntries(fields.map(field => [field, expect.any(String)])) } });
  it('APP-IN-01-UTCID01 accepts complete sitter application', () => {
    expect(check()).toEqual({ phone: '+84912345678' });
  });
  it('APP-IN-01-UTCID02 invalid email and phone report errors under each field', () => {
    expect(() => check({ email: 'sai', phone: '12' })).toThrow(wrong(['email', 'phone']));
  });
  it('APP-IN-01-UTCID03 blank identity number is rejected', () => {
    expect(() => check({ identityNumber: '' })).toThrow(wrong(['identityNumber']));
  });
  it('APP-IN-01-UTCID04 accepts 10 work areas of 80 characters each; rejects 11 work areas', () => {
    const areas = count => Array.from({ length: count }, (_, index) => `${index}`.padEnd(80, 'a'));
    expect(check({ workAreas: areas(10) })).toEqual({ phone: '+84912345678' });
    expect(() => check({ workAreas: areas(11) })).toThrow(wrong(['workAreas']));
  });
  it('APP-IN-01-UTCID05 current residence address is optional', knownDefect({
    report3: () => { expect(check({ residence: '' })).toEqual({ phone: '+84912345678' }); },
    current: () => { expect(() => check({ residence: '' })).toThrow(wrong(['residence'])); }
  }));
});

describe('APP-MAIL-02 enqueue', () => {
  const setup = ({ verified = true } = {}) => {
    const updateOne = jest.fn(async () => ({}));
    const query = value => ({ session: () => query(value), select: () => query(value), lean: async () => value, then: (ok, bad) => Promise.resolve(value).then(ok, bad) });
    const models = { ApplicationMail: { updateOne }, Contact: { exists: () => query(verified ? { _id: 'contact' } : null) }, User: { findOne: () => query(null), findById: () => query(null), exists: () => query(null) } };
    const connection = { models, model: name => models[name] ?? { findOne: () => query(null), exists: () => query(null) },
      db: { collection: () => ({ findOne: async () => null }) } };
    const contactCrypto = { decrypt: value => value.replace('cipher:', ''), lookup: () => ({ lookupKey: 'lookup' }) };
    return { updateOne, service: createApplicationMailService({ connection, contactCrypto, delivery: {}, clock: () => NOW }) };
  };
  const application = over => ({ _id: 'app-1', version: 1, state: 'PENDING', applicationCode: 'PWC-APP-1', contactChannel: 'EMAIL', contactCiphertext: 'cipher:ungvien@example.org', ownerUserId: null, ...over });
  it('APP-MAIL-02-UTCID01 enqueues confirmation email with application code for guest applicant', async () => {
    const { service, updateOne } = setup();
    await service.enqueue(application());
    expect(updateOne).toHaveBeenCalledWith({ _id: 'app-1:1' }, { $setOnInsert: expect.objectContaining({ applicationCode: 'PWC-APP-1', deliveryState: 'PENDING', nextAttemptAt: new Date(NOW) }) },
      expect.objectContaining({ upsert: true }));
  });
  it('APP-MAIL-02-UTCID02 skips sending but records entry when signed-in user has unverified email', async () => {
    const { service, updateOne } = setup({ verified: false });
    await service.enqueue(application({ ownerUserId: '111111111111111111111111' }));
    expect(updateOne.mock.calls[0][1].$setOnInsert).toMatchObject({ deliveryState: 'SKIPPED', failureCode: 'VERIFIED_EMAIL_UNAVAILABLE' });
  });
  it('APP-MAIL-02-UTCID03 deduplicates one email per state change keyed by application ID and version', async () => {
    const { service, updateOne } = setup();
    await service.enqueue(application()); await service.enqueue(application()); await service.enqueue(application({ version: 2, state: 'REJECTED' }));
    expect(updateOne.mock.calls.map(call => call[0]._id)).toEqual(['app-1:1', 'app-1:1', 'app-1:2']);
  });
});
