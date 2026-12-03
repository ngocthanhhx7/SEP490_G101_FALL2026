# Product ratings storage before release

Production enables product sales and the current database does not contain
`productratings`. The candidate registers `ProductRating` and the normal
provisioner would create the collection during activation. The reviewed release
wrapper rejects collection additions, so this storage must be provisioned
separately before activation and included in the release baseline.

The migration scope is an empty `productratings` collection with default options
and its model's indexes. It has no backfill. Expected keys, in order:

| Keys | Constraint |
| --- | --- |
| `_id: 1` | MongoDB default |
| `orderId: 1, productId: 1` | Unique per order and product |
| `productId: 1, status: 1, submittedAt: -1, _id: -1` | Public product listing |
| `submittedAt: -1, _id: -1` | Moderation ordering |
| `status: 1, rating: 1, submittedAt: -1, _id: -1` | Moderation filters |
| `customerId: 1, orderId: 1` | Customer order lookup |

Capture the current server revision, collection options and all index metadata
before preparing the exact DDL. Confirm the index names and options against
`ProductRating` on the reviewed candidate. If the collection already exists,
stop on unexpected options, indexes or documents and reconcile the observed
state before resuming.

Use a fresh encrypted backup with verified key recovery and restore it to an
isolated replica set. Run the proposed migration twice there and verify the
second pass makes no changes. The only metadata delta must be the new
collection and the listed indexes. Check unique enforcement and the rating
flows using synthetic data in the clone. Review the resulting manifest and
obtain production approval for that exact operation before applying it.

After the separate production migration, verify collection options and index
definitions, then capture the new baseline for the reviewed main release.
Rehearse the normal provisioner against that baseline. If application rollback
is required, preserve the additive collection and any ratings received after
cutover. Do not drop the collection or replay an archive over live writes.

See the [ProductRating model](../../backend/src/models/product.model.js) and the
[release wrapper contract](../deployment/release-reviewed-wrapper.md).
