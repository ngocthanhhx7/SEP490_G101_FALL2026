import { SECONDARY_UNVERIFIED } from '../constants/contact-states.js';

// A Customer's second sign-up contact (SECONDARY_UNVERIFIED) never blocks anyone. Invariant kept by every writer:
// a live claim never exists beside, or older than, a record that owns the same value (UNVERIFIED or VERIFIED).
// Any write that makes a value owned therefore ends its claims; `contact_secondary_claims` serves the filter.
export function releaseSecondaryClaims(Contact, { channel, lookupKey }, session) {
  return Contact.updateMany({ channel, lookupKey, state: SECONDARY_UNVERIFIED },
    { $set: { state: 'REPLACED' } }, { session });
}

// The account's own unproven contact on a channel ends when the account proves another value there.
export function releaseOwnSecondaryClaim(Contact, { userId, channel }, session) {
  return Contact.updateMany({ userId, channel, state: SECONDARY_UNVERIFIED },
    { $set: { state: 'REPLACED' } }, { session });
}

// Creating the claim first as UNVERIFIED puts its key into `contact_active_unique` inside the transaction, so a
// concurrent writer that makes the value owned conflicts with it (the transaction retries, then sees the owner),
// and an owner committed meanwhile fails the insert with E11000. The claim then leaves that index.
export async function createSecondaryClaim(Contact, { userId, channel, lookupKey, canonicalCiphertext }, session) {
  const [placeholder] = await Contact.create([{ userId, channel, lookupKey, canonicalCiphertext, state: 'UNVERIFIED' }],
    { session });
  await Contact.updateOne({ _id: placeholder._id, state: 'UNVERIFIED' }, { $set: { state: SECONDARY_UNVERIFIED } },
    { session });
  return placeholder._id;
}
