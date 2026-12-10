// Contact.state values.
// UNVERIFIED: a counter customer's phone, not yet proven; it already belongs to that account.
// SECONDARY_UNVERIFIED: the second contact a customer gave at sign-up (email or phone not used
// for the OTP). It claims nothing: another person may still register or link the same value,
// which ends the claim. The first OTP sign-in with that value makes it VERIFIED.
export const CONTACT_STATES = Object.freeze(['UNVERIFIED', 'VERIFIED', 'REPLACED', 'SECONDARY_UNVERIFIED']);
export const SECONDARY_UNVERIFIED = 'SECONDARY_UNVERIFIED';
// States that own a value; only these block registration, contact change and sitter intake.
export const OWNING_CONTACT_STATES = Object.freeze(['VERIFIED', 'UNVERIFIED']);
