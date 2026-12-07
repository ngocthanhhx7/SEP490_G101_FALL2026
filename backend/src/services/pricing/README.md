# Deterministic backend pricing

`pricing-calculation.service.js` calculates exact integer VND from approved versioned prices/policies using BigInt intermediate arithmetic. `pricing.service.js` owns quote snapshots and owner/kind/expiry reads; `pricing.repository.js` loads pricing records and shared owned-pet/service context. `pricing-management.service.js` validates Admin policy changes, including reading the latest service policy and updating versioned weight/trait surcharge rules (`GET /api/v1/pricing/services/:serviceId/policy`, `POST /api/v1/pricing/services/:serviceId/rules`). No ranking model influences price.

`public-service-pricing.service.js` projects approved current UC-08 pricing details for the selected public service only (`GET /api/v1/services?workflowFor=<serviceId>`). It exposes weight/trait rates, multi-visit rates, grooming reference prices, approved tier rates and configured pickup fees without audit or customer data. Missing policies are null; checkout remains authoritative.

Mounted independently of AI at `/api/v1/pricing/quotes` when authentication is enabled. A quote does not create a booking or collect money. Existing money operations must validate their authoritative policy/version again. Unknown taxes and unapproved surcharges cannot be guessed.

`care-trait-policy.service.js` implements the explicit owner-approved additive migration for capability traits and selected-duration play. A fresh dry-run source hash gates apply; unknown/charged/conflicting rules stay closed. See [booking pricing correction](../../../../doc/testing/booking-care-trait-pricing-2026-11-05.md).
