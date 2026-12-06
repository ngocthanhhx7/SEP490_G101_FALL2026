# Deployment tools

`provision-workflows.js` dry-runs the 15 sourced care SOPs. After reviewed main,
fresh backup and isolated restore/rehearsal, apply requires `WORKFLOW_PLAN_HASH`
from that dry-run, explicit existing `WORKFLOW_ADMIN_ID`, and
`WORKFLOW_RELEASE_APPROVED=2026-11-18`. It adds only immutable workflow history
storage, then uses Admin domain commands to save/publish eligible empty workflows;
existing Admin content conflicts fail closed. Retry resumes matching saved drafts
or leaves matching publications unchanged. Keep the plan/result in private operator
evidence. Never run at startup. See [sources](../../../doc/care-workflow-sources.md).

Production operator steps: [EC2 environment guide](../../../doc/deployment/ec2-environment-guide.md).

`release-reviewed.sh --check FULL_SHA` validates a prepared release and private,
root-owned evidence without starting containers or provisioning storage.
`--activate FULL_SHA` repeats every check under the same `shared/deploy.lock`
used by `activate-release.py`, then calls that existing activator. It adds
artifact/runtime checks, fresh encrypted backup and isolated restore attestations,
an exact additive index plan, environment preservation and origin TLS readiness.
It never creates a backup, manufactures GitHub approval, edits `.env`, runs
arbitrary hooks, or rolls back database records/indexes. The operator must first
verify reviewed `main` and CI, prepare the encrypted backup, recover its key and
rehearse provisioning twice in an isolated restore. See the
[release wrapper contract](../../../doc/deployment/release-reviewed-wrapper.md).

Reference catalog candidate: `ensure-indexes.js`, `provision-demo-catalog.js`
and `provision-hanoi-demo.js` accept `--reference-catalog=target`. The same option
is supported by the affected seed/demo CLIs. After the reviewed copy/shadow gate,
production defaults to target; dev/test default to legacy. Choice is bound to
the connection before any model construction and cannot be switched later.
Target deployment provisions only `reference_catalog` for breeds/traits, asserts
strict validator/exact index shape, and rejects leaked legacy registry models.
See [candidate cutover plan](../../../doc/database/reference-catalog-candidate.md).

`provision-demo-catalog.js` installs the owner-approved 13-service sheet catalog.
Dry-run is the default. After backup, use the reviewed image with `--apply` and
explicit `CONFIRMED_CATALOG_KEY=pawworld-demo-sheet-2026-10-30-v1` plus
`CONFIRMED_CATALOG_DATABASE` equal to that environment's `MONGO_DB`. The service
records an idempotent migration and preserves Admin-created versions and existing
booking snapshots. It creates no accounts, contracts, assessments or transactions.
The development seed remains forbidden on production.
R25-02 restores the original vet escort as part of this command. It reactivates
only a version retired by the earlier demo catalog run.

R25-21 requires publishing the responsibility policy from the reviewed backend
image before using UC-25. Run `node scripts/seeds/registration-policies.js --booking-responsibility`
in the image to preview the slug, version and hash. Run the same command with
`--apply` against the intended database to publish the current version. A rerun
keeps the approved record. Online confirmation stays blocked without a current
published policy. The same command works from `backend/` in a local checkout.

`provision-storefront-catalog.js` adds the nine product fixtures and 20 inherited
owner-authorized PawWorld sample products. It defaults to dry-run. After backup,
apply from the reviewed image with `CONFIRMED_PRODUCT_CATALOG_KEY=pawworld-storefront-sample-2026-11-04`
and `CONFIRMED_PRODUCT_DATABASE` matching `MONGO_DB`. It preserves every existing
product, including stock, visibility and Admin price edits. Sample provenance is
stored on new products; no customer/order/rating/sales data is imported.
`--backfill-photos` previews eligible MongoDB photo updates with the same explicit
database/key confirmation. Add `--apply` after backup to fill empty photo arrays
only on labelled sample products with `detailsVersion=0`; existing images and
Admin-edited records are skipped. Each update increments the details version,
preserving optimistic concurrency. Stock, holds, price and visibility are untouched.
Runtime readers query MongoDB; catalog constants are provisioning inputs only.
Only enable `PRODUCT_SALES_ENABLED=true` after these reviewed runtime/index/catalog
gates; keep all other `.env` values and persistent database volumes intact.

`ensure-indexes.js` registers runtime models, creates their collections/indexes,
and provisions raw finance/scheduling storage when their feature flags are enabled.
When `CUSTOMER_TIER_JOB_ENABLED=true`, it also provisions JOB-05 storage and
inserts the initial policy only if no policy exists. Enable the worker only when
the booking, payment and product-order read sources are available.
It verifies the required payroll, finance and scheduling indexes before reporting
`INDEXES_READY`. Run it with the release image and the target environment after
backup and before activation (the activation script already does this). This is
additive storage provisioning: no demo users, contracts, catalog edits or business
transactions are inserted. Conflicting indexes, duplicate data and the obsolete
all-history payroll period index stop deployment for a reviewed migration; this
command never drops or replaces an existing index. A failed run may leave additive
collections/indexes in place and is safe to repeat after the conflict is resolved.

Finance-enabled activation also requires the six reviewed raw native validator
contracts. New raw collections receive their source options; existing missing or
drifted validators stop activation and require the separate guarded operator
preflight/install/reverse command. ensure-indexes never performs collMod or
overwrites a foreign validator. See the [native validation gates](../../../doc/database/raw-operational-validation-2026-11-08.md).

`extract-hanoi-routing.py` clips an operator-supplied public OSM PBF using
separately installed osmium 4.3.2, preserving routing tags, complete references
and relevant turn restrictions. It refuses existing output, emits hashes and
counts, and never downloads or deploys data. Generated graph files stay outside Git.
`check-private-media-memory.py` and its adjacent `.mjs` are isolated Linux
diagnostics, not application startup code. The Python runner requires a built
full-SHA application image, root Docker access and spare RAM; it creates a unique
internal network and temporary Mongo/Node containers without production env,
volumes or published ports. It removes only those generated resources afterward.
See the [memory evidence and limits](../../../doc/deployment/aws/r2-private-media.md).
The adjacent `../test-esms.js` is an operator-only, one-request transport smoke test:
from `backend/`, run `node --env-file-if-exists=.env scripts/test-esms.js --sandbox`
with `ESMS_TEST_PHONE` in a private environment. `--live` sends a real SMS and requires
authorization for that recipient. Do not rerun after acceptance/timeout just because
the handset has not received a message; check the provider delivery record first.
Optional `ESMS_TEST_RECEIPT` writes a private, exclusive receipt without OTP/phone;
keep it outside Git. This script does not enable SMS registration/login in the UI.

From `backend/`, run `node --env-file-if-exists=.env scripts/deployment/staging-preflight.js`.
Use a private, ignored staging `.env` or the hosting secret store. Output contains field names
and an offline validation status only; exit 1 blocks invalid input. This command does not start
the app, connect to MongoDB, send OTP, enable a scheduler or certify deployment readiness.

The validator reuses runtime configuration and adds the P35 staging policy: production security
mode, IPv4 loopback behind a local proxy or managed-host wildcard bind, separate `*_staging` database, explicit disabled development seed,
enabled email delivery, separate auth keys and TLS without weakened certificate validation.
Set `STAGING_MONGO_TOPOLOGY=remote` for a TLS-validated remote replica set. The explicit
`local-ec2` option accepts only authenticated `mongodb://` replica-set URIs whose every
host is the literal `127.0.0.1` or `::1`; it does not accept network hosts or mixed URIs.
Registration and login currently require email; SMS alone cannot satisfy that gate. Real email
delivery must still pass the integration gate. `TRUST_PROXY_HOPS` remains a measured topology decision.

See [staging runbook](../../../doc/deployment/p35-staging-runbook.md) and
[verification matrix](../../../doc/deployment/p35-verification.md). P34 owns changes to
runtime registration, manifests and shared auth/proxy configuration.

Customer tiers remain disabled by default. Provisioning inserts an unapproved DRAFT sample, not an approved spending/discount policy. Before enabling, the owner must approve exact versioned values and spend-source acceptance (including refund and additional sales-source behavior). Record `state: APPROVED`, BSON Date `approvedAt`, `approvedBy` and `approvalReference` only for that actual reviewed decision; never manufacture approval metadata. Reads/runs refuse DRAFT or unmarked policies. Staged-result application also requires the same current approved version within its fenced transaction, so changing/revoking a policy blocks stale resumed writes. Existing unmarked policies are not implicitly approved or backfilled. This PR does not enable the job or approve any real discount.

## Đổi tên 21 tài khoản fixture trên production (Batch A)

Batch A dùng `run-batch-a.py` của release đang phục vụ (`plan` | `apply` | `rollback`) cùng chữ ký Ed25519 của owner, phiên `ADMIN` đang hoạt động và `verified-backup.json` trong `/opt/pawworldcare/shared/batch-a/`.

## Unified Production Migration (Batches 3–9)

`run-unified-migration.py` (<batch-3..batch-9> <plan|apply|rollback>) chạy qua container đang phục vụ (`run-unified-migration.js` + `unified-migration-approval.js`), kiểm tra quyền root, `deploy.lock`, bản phát hành hiện hành, `verified-backup.json` (< 1 giờ), chữ ký Ed25519 của owner cho từng batch và phiên `ADMIN` của đúng operator ngay trong transaction MongoDB trước khi ghi journal vào `demopopulationruns`. Lệnh không mở route HTTP mới và không thêm collection/index mới.

## Delegated Production Migration (`run-delegated-migration.py`)

`run-delegated-migration.py` (`<grant-id> <batch-3..batch-9> <plan|apply|rollback>` hoặc `--revoke <grant-id>`) là entrypoint ủy quyền không tương tác chạy qua container đang phục vụ (`run-delegated-migration.js` + `delegated-execution-approval.js`) khi Chủ dự án cấp quyền thực thi tự động có phạm vi và thời hạn:
- Yêu cầu quyền `root`, khóa `deploy.lock`, bản phát hành đang hoạt động và image container khớp `REVISION`.
- Xác thực grant root-owned `0600` tại `/opt/pawworldcare/shared/delegated-execution/grants/<grant-id>.json` + public key Ed25519 riêng của agent (`principalType: DELEGATED_MIGRATION_AGENT`, giới hạn revision, database `paw_world_care`, operation, batch, mode và TTL `<= 24 giờ`), không dùng phiên `ADMIN` hay chữ ký cá nhân của owner, và ghi `operatorRef = delegated:<grantId>:<principalId>` trung thực vào `demopopulationruns`.
- Với `apply`/`rollback`, yêu cầu thêm `verified-backup.json` (`< 1 giờ`), chữ ký Ed25519 per-batch (`<= 30 phút`, lồng trong hạn grant) và chặn dùng lại `approvalId` giữa các batch. Hỗ trợ `--revoke <grant-id>` để thu hồi ngay lập tức sau khi hoàn tất cutover.
