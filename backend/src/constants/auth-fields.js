export const CHALLENGE_KEYS = new Set(['channel', 'contact', 'purpose']);
export const VERIFICATION_KEYS = new Set([
  'challengeId',
  'channel',
  'contact',
  'purpose',
  'code'
]);
// REGISTER may name the second contact up front so it is checked before a code is sent.
export const REGISTRATION_CHALLENGE_KEYS = new Set([...CHALLENGE_KEYS, 'secondaryContact']);
export const REGISTRATION_VERIFICATION_KEYS = new Set([
  ...VERIFICATION_KEYS,
  'policyVersions',
  'displayName',
  'familyAndMiddleName',
  'givenName',
  'birthDate',
  'gender',
  'secondaryContact'
]);
