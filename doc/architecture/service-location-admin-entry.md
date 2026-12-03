# Admin service location entry

The existing `services.presentation.locations` bounded array remains authoritative (HOME, FACILITY, OUTDOOR). The existing `serviceversions` record owns the actor, reason, version and audit for each Admin change. No collection, index, endpoint or environment setting is added.

For an Admin-created service with no presentation, the existing location command may initialize an embedded presentation with the chosen locations, empty preparation/exclusions/FAQ arrays and updatedAt. Category and duration stay absent until factually configured. The embedded provisioningRunId becomes optional because an Admin change is audited through serviceversions, not a provisioning run; existing provisioningRunId values and the legacy tooling schema remain intact.

The transaction appends a catalog version and updates the service with CAS on updatedAt, or presentation absence for first initialization. A future-effective latest service version is rejected with SERVICE_CHANGE_SCHEDULED to avoid activating scheduled catalog fields early. Public reads expose locations independently of category. Existing visits retain their embedded location; current booking validation still checks availability.

No backfill or DDL is required: existing documents remain byte-for-byte unchanged until an explicit Admin save. Integration tests use isolated MongoDB and verify create/read/reload, validation, audit, stale/concurrent writes, future versions, authorization and existing metadata. Browser acceptance covers the actual workspace with synthetic transport plus the real isolated backend. A release follows normal reviewed-main backup/restore gates; this feature PR does not deploy or mutate production.

Rollback: revert the source PR. Retain all service versions and Admin-selected locations; do not delete audit records or replace presentation with old seed defaults. The old runtime can read bounded embedded locations without requiring provisioningRunId on reads.
