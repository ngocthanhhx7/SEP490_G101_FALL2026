# MongoDB diagnostics

`rehearse-archive-restore.js` requires absolute paths to the official
`mongodump` and `mongorestore` binaries. It creates its own two disposable
MongoDB 8.0.34 replica sets and ignores database environment variables. From
`backend/`, run `node scripts/database/rehearse-archive-restore.js <mongodump> <mongorestore>`.
The script compares BSON and storage metadata, checks two provisioning passes
and deletes its temporary synthetic archive.

`benchmark-pet-overlap.js` starts its own disposable MongoDB 8.0.34 replica set.
Run `node scripts/database/benchmark-pet-overlap.js` from `backend/` to compare
the pet overlap query with and without the nonunique `pet_schedule_overlap`
index on the same synthetic visits. The output records query plans, warm read
latency, index size and insertion timing for batches of 100 visits. It uses
only the replica URI created by the script.

`migrate-single-account-role.js` defaults to a bounded read-only plan saved at a
new private `SINGLE_ACCOUNT_ROLE_MANIFEST` path. `--apply` requires matching
`CONFIRMED_SINGLE_ROLE_DATABASE`, `CONFIRMED_SINGLE_ROLE_DIGEST`,
`CONFIRMED_SINGLE_ROLE_CONTRACT=SINGLE_ACCOUNT_ROLE_V1` and
`CONFIRMED_SINGLE_ROLE_WRITERS_FROZEN=true`. These are per-operation confirmations,
not runtime .env changes. Unknown/ambiguous roles and foreign validators block.
Drain old writers, including approval's former add-to-set writer, before apply.
Use the reviewed main source and a fresh backup/isolated replica rehearsal.
The exact previous four-role validator supports an enum-only upgrade when every
existing user already meets that contract. The upgrade preserves users and sessions.

For `--restore-validator`, point `SINGLE_ACCOUNT_ROLE_MANIFEST` at the original
apply journal and confirm a fresh inspection digest. It only restores the known
prior validator. An older validator cannot be restored while a Sale Staff account
exists. Migrated roles and revoked sessions remain. Journal files use
exclusive private creation, fsync and atomic replace. Never elevate the app role
to obtain collMod; use the existing authorized database operator. See the
[scope, cutover and rollback](../../../doc/architecture/single-account-role-2026-11-09.md).

`retire-empty-accrual-queue.js` prepares only the empty earningaccrualtasks
namespace under EMPLOYEE. It does not extend the old16-store retirement scope.
Set a new private `EMPTY_ACCRUAL_QUEUE_MANIFEST` path for default dry-run. Apply/
restore also require exact `CONFIRMED_EMPTY_ACCRUAL_QUEUE_DATABASE`, fresh
`CONFIRMED_EMPTY_ACCRUAL_QUEUE_DIGEST`,
`CONFIRMED_EMPTY_ACCRUAL_QUEUE_SCOPE=earningaccrualtasks-empty-employee-only` and
`CONFIRMED_EMPTY_ACCRUAL_QUEUE_WRITERS_FROZEN=true`; journal writes are durable.
These flags do not grant owner approval. Production drop requires the separate
decision and [concrete gates](../../../doc/database/empty-accrual-queue-retirement-2026-11-08.md).

`validate-raw-operational.js` defaults to bounded aggregate preflight of six raw
stores; it reports invalid counts/digests without private document values. Existing
foreign validators block installation. `--manifest=<new-private-file>` saves a
new rollback snapshot; `--apply` requires that new journal path plus matching
`CONFIRMED_RAW_VALIDATION_DATABASE`, `CONFIRMED_RAW_VALIDATION_DIGEST` and
`CONFIRMED_RAW_VALIDATION_CONTRACT=raw-operational-v1`. These are per-operation
confirmations, not new runtime .env settings. The journal uses fsync/atomic replace
before each DDL and records partial/unknown acknowledgements. `--restore` consumes
the apply journal and a fresh digest, retains new writes and only restores known
prior validator options. Multi-collection DDL is not atomic. An app principal
without collMod must not be granted additional privileges to retry; use the
existing authorized operator workflow. See the [mandatory rollout gates](../../../doc/database/raw-operational-validation-2026-11-08.md).

`check-storage-contracts.js [--catalog-provenance=required|optional|unasserted]`
only reads collection/index metadata for the selected runtime and feature flags.
Run with `node --env-file-if-exists=.env scripts/database/check-storage-contracts.js
--catalog-provenance=required` after the required-provenance catalog cutover.
The default leaves catalog provenance unasserted; rollback tooling may explicitly
select `optional`. It never creates storage, starts jobs or calls providers.
Exit 1 means a critical mismatch or unreadable metadata; missing nonunique read
indexes produce warnings with exit 0. `READY` covers only the manifest contracts;
`unasserted` explicitly lists validator/collection coverage gaps, including raw
financial validators that have no approved native contract. No usage/latency or
full financial integrity claim follows. See the [scope and evidence](../../../doc/database/storage-contract-drift-2026-11-08.md).

`refine-catalog-storage.js --scope=presentations|indexes` defaults to a new private
manifest dry-run. Apply/restore require explicit database, digest and writer
freeze. Follow the [refinement plan](../../../doc/database/database-layout-refinement-2026-11-08.md)
and exact live-operation approval; default runtime provisioning performs no drop.

`retire-reference-catalog.js` inspects the two matched legacy catalogs before
retirement or restores/reconciles them before rollback. Read the
[cutover procedure](../../../doc/database/reference-catalog-cutover-2026-11-08.md).

`retire-legacy-storage.js` inspects the fixed 16 retired partner-compensation
stores and writes a new metadata manifest. Apply requires an empty-store digest,
database confirmation and writer freeze; restore recreates missing empty stores
only. Read the [retirement and rollback procedure](../../../doc/database/legacy-storage-retirement-2026-11-08.md).

`reset-demo-workflows.js` defaults to a bounded read-only dry-run. The explicit
`--apply` path requires the matching database/digest and confirmed writer drain;
it deletes demo workflow records and manifested demo sitters, reconciles product
reservations and verifies retained BSON in one transaction. It does not drop
collections/indexes or modify environment/provider objects. Follow the
[reset and rollback plan](../../../doc/database/demo-core-reset-2026-11-08.md)
and obtain approval for the concrete live operation before apply.

`audit-layout.js` uses the configured backend environment to read collection
sizes, indexes, scalar unique-key duplicate counts and 12 explicitly declared
current references. Run with `node --env-file-if-exists=.env
scripts/database/audit-layout.js`. It disables Mongoose autoCreate/autoIndex,
does not provision storage, and emits aggregate counts and schema metadata only.
Queries use a 5 second bound and a two-connection pool. This is not a snapshot
across collections, an index-usage measurement or a full nested/business audit.
Missing references need domain investigation; they do not authorize deletion.
Prefer a read-only database principal; never include raw output containing
private documents or credentials in a public report.
Use audit-layout.js --integrity for the bounded business-data inspection.
It counts violations in a read-only MongoDB snapshot, with separate statuses for
truncated, absent or unavailable data. The integration suite provisions a disposable
replica set and exercises both defects and supported history. See the
[Phase 2 integrity audit](../../../doc/database/phase-2-data-integrity-audit.md).


`benchmark-mail-indexes.js` always starts its own disposable MongoDB 8.0.34 with
synthetic data; it never accepts a remote URI. Run directly with Node. It compares
the existing mail index with a partial FIFO candidate at 1k/10k/100k rows under
three distributions. Reports include warmed sequential read p50/p95, throughput,
insert duration, examined keys/documents, checkpointed index bytes and client
RSS. RSS is not MongoDB memory; throughput is not concurrent worker capacity.
No SMTP/provider is used. Run benchmarks outside CI; timing is environment dependent.

`benchmark-catalog.js --baseline=<full-SHA>` loads the baseline catalog service
from the local Git object and compares it with current source on one isolated
synthetic catalog. It checks DTO equality, driver command count, warmed sequential
latency and client RSS. It does not access a configured or remote database.

See the [staged plan](../../../doc/database/mongodb-optimization-plan-2026-11-07.md)
before making schema/index/lifecycle changes. Neither diagnostic script migrates
or deletes application data.

`migrate-service-presentations.js` defaults to dry-run. After review, backup,
isolated restore verification and a source-provisioning freeze under the deploy
lock, apply requires `--apply`, `CONFIRMED_PRESENTATION_DATABASE` matching the
configured database, and `CONFIRMED_PRESENTATION_DIGEST` matching a fresh dry-run.
It copies legacy metadata into its parent Service in per-document transactions;
it never overwrites different embedded metadata or deletes legacy documents.
The dry-run blocks orphan/duplicate parents, conflicts, unknown fields, invalid
embedded values and documents exceeding 256 KiB. The command is limited to
1,000 source documents with batch size 100; expand that reviewed migration budget
explicitly if a future catalog exceeds it. Partial progress is safe to rerun.
Keep source provisioning frozen until post-copy comparison passes. Roll back
code to the previous release while legacy data remains; no reverse copy is needed.
Physical cleanup is a separate approval after the rollback window and fresh
comparison. This command does not drop collections or activate TTL indexes.

`migrate-catalog-audits.js` defaults to copy dry-run. It adds only three provenance
fields to each existing canonical version, retaining all legacy sources. It never
invents history or overwrites conflicts. `--phase=cleanup` proposes three legacy
audit-store drops after full coverage and required native validators;
`--phase=restore` reconstructs old records, including post-cutover events, before
old-code rollback. Restore leaves embedded metadata intact.

Apply requires `--apply`, `CONFIRMED_CATALOG_AUDIT_DATABASE` and a fresh
`CONFIRMED_CATALOG_AUDIT_DIGEST`. For restore this is the returned version digest;
for copy/cleanup it is the source digest. Cleanup/restore also require
`CONFIRMED_CATALOG_AUDIT_CLEANUP=source-copies-only` and
`CONFIRMED_CATALOG_WRITERS_DRAINED=true`. Flags are operator assertions, not proof
of permission, backup or drain. Caps: 10,000 source and version records, source
64 KiB, parent 1 MiB, batch 100 and bounded queries. BSON types remain intact.

App readWrite lacks collMod. Existing operator credentials install the reviewed
four strict/error validators only after clean copy/catch-up. Never grant app
privileges to retry. Before rollback, reverse-copy and verify, then operator
changes these validators to the reviewed optional-provenance form before old
writers restart. Do not overwrite foreign validators without review.

`benchmark-catalog-audit-storage.js` uses isolated synthetic MongoDB to compare
full duplicate audits with embedded provenance at 1k/10k/100k. It measures logical
BSON, data/index storage and writes; synthetic timing is not production capacity.
See [catalog audit storage plan](../../../doc/database/catalog-audit-storage-plan-2026-11-07.md).

`benchmark-catalog-point-lookups.js` runs isolated synthetic point-time queries at
1k/10k/100k version documents with the current unique/history indexes. It compares
selection equality, examined keys/documents and warmed latency without creating
or dropping any production index. Fixtures exercise query shape, not full domain
records; timing is not production capacity.

`provision-booking-owner-index.js` defaults to bounded aggregate dry-run and never
creates an absent bookings collection. Apply requires `--apply`, matching
`CONFIRMED_BOOKING_INDEX_DATABASE`, fresh `CONFIRMED_BOOKING_INDEX_DIGEST`, and
`CONFIRMED_BOOKING_INDEX=customerId:1,_id:-1`. It adds one non-unique index only,
reuses equivalent plain indexes, preserves existing data/indexes and reports any
concurrent owner/_id change after build (`ownerKeyDigest` covers only these
fields, not the complete booking snapshot). No drop/TTL/backfill is performed.

`benchmark-booking-owner-index.js` and `benchmark-booking-owner-writes.js` run
synthetic isolated query/storage and bulk-write comparisons. Both checkpoint
before storage measurements. These fixtures do not establish production latency
or full booking schema validity.

`benchmark-calendar-reads.js` compares the old per-day calendar with batched
snapshot reads at1k/10k/100k revisions and1/7/31days. It checks identical output,
data command count, returned document BSON and warmed latency in isolated MongoDB.
Short ranges may pay consistency overhead; timings are not production capacity.

`repair-four-employee-onboarding.js` is restricted to the owner's four-employee confirmation of 09/11/2026. Default dry-run requires a new private `EMPLOYEE_ONBOARDING_MANIFEST` path. Explicit `--apply` additionally requires `CONFIRMED_EMPLOYEE_DATABASE`, `CONFIRMED_EMPLOYEE_ONBOARDING=OWNER_FOUR_EMPLOYEES_2026_11_09` and an existing active `EMPLOYEE_ONBOARDING_ADMIN_ID`. Freeze writers, compare the fresh plan digest/population and rehearse on an isolated restored backup. It preserves old contracts, audits corrected versions and never creates coordinates/reviews. After superseding a future contract, retain a backend with superseded-aware readers; do not revive older readers blindly. See [design and rollout](../../../doc/testing/dispatch-onboarding-2026-11-09.md).

`upgrade-system-setting-validator.js` inspects `systemsettingversions` in dry-run mode by default. With `--apply` and `CONFIRMED_SYSTEM_SETTING_DATABASE` matching `config.database`, it additively expands `changeAudit.action.enum` to include all four approved `system-setting` provenance actions while preserving `strict`/`error` validation and blocking on incompatible or missing validators. See [system settings storage](../../../doc/database/system-settings-storage.md).

`backfill-employee-codes.js` assigns missing `employeeCode` values (`NV-<YYYY>-<6 digits>`) on `employmentcontracts` using the shared `EmploymentDocumentCounter` (`_id: 'employment'`). All contracts belonging to the same pet sitter receive the same code (reusing an existing contract or `EmploymentDocument` code first, otherwise allocating a new sequential code). Default mode is read-only dry-run and prints the count of contracts and planned codes without writing; pass `--apply` to execute atomically in a transaction. Re-running `--apply` changes nothing.

```bash
# Dry-run (mặc định, không ghi dữ liệu)
node --env-file-if-exists=.env scripts/database/backfill-employee-codes.js

# Áp dụng ghi dữ liệu
node --env-file-if-exists=.env scripts/database/backfill-employee-codes.js --apply
```

`audit-grooming-legacy-vietqr-links.js` is a read-only diagnostic for UC-60 legacy grooming VietQR appointments (`shopPayments` missing or `[]`, `payment.method === 'VIETQR'`, no `payment.payosOrderCode`) that still have a non-counter `VERIFIED` `PAYOS` row in `payments` unlinked by order code or intent. It requires `--read-only-ack`, disables `autoCreate`/`autoIndex`, performs only `find` queries, and prints only `{ at, readOnly, count, codes }` with no customer PII. Run with `node --env-file-if-exists=.env scripts/database/audit-grooming-legacy-vietqr-links.js --read-only-ack` (or pass `--mongo-uri=... --db=...`).
