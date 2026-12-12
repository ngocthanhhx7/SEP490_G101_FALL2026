# Service Photos Storage & Catalog Media API

All paths below are relative to `/api/v1/services`. Service photos are stored directly in MongoDB (`servicephotos`) as optimized WebP blobs (`<= 1600×1600`, `<= 1 MiB`) and referenced via bounded metadata (`<= 6` entries per service) on `services.photos` with dedicated optimistic concurrency (`services.photosVersion`).

## Data Model Contract

- **`servicephotos`**: `{ serviceId, digest (SHA-256), content (Buffer, select: false), byteLength, width, height, uploadedBy, createdAt }`, unique index `{ serviceId: 1, digest: 1 }`.
- **`services.photos[]`** (max 6 entries): `{ url, alt?, role, position? }` where `role` is one of `HERO`, `GALLERY`, `STEP_CHECK_IN`, `STEP_EXECUTION`, `STEP_CHECK_OUT`.
- Uploading a new photo with `role: HERO` demotes any prior `HERO` entry to `GALLERY` inside the same `unitOfWork` transaction and cleans up orphaned `servicephotos` blobs sequentially (`R08`).

## Endpoints

| Method / Path | Access | Contract |
| --- | --- | --- |
| `GET /:serviceId/photos/:digest` | Public (rate-limited) | Serves `image/webp` (`X-Content-Type-Options: nosniff`, immutable cache) only when the referenced digest is present on `services.photos` and the service's effective `ServiceVersion` is `ACTIVE` and `PolicyVersion` is `PUBLISHED`; otherwise `404`. |
| `GET /admin/:serviceId/photos/:digest` | `STAFF` / `ADMIN` | Serves `image/webp` (`Cache-Control: private, no-store`) including `DRAFT`/`INACTIVE` services. |
| `POST /admin/:serviceId/photos` | `ADMIN` + CSRF | Raw JPEG/PNG/WebP upload (`<= 5 MiB`, `<= 4 MP`) with `X-Service-Photos-Version` CAS header and optional `X-Service-Photo-Role`, `X-Service-Photo-Alt` (URI-encoded UTF-8), `X-Service-Photo-Position`. Returns `{ serviceId, photosVersion, photos }`. |
| `PUT /admin/:serviceId/photos/:photoIndex` | `ADMIN` + CSRF | Replaces slot `0..5` under CAS `X-Service-Photos-Version` and removes orphaned blobs. |
| `DELETE /admin/:serviceId/photos/:photoIndex` | `ADMIN` + CSRF | Removes slot `0..5` under CAS `X-Service-Photos-Version` and cleans orphaned blobs. |

Public `GET /api/v1/services` and Admin `GET /api/v1/services/admin` include `details.photos` (public) and `photos` + `photosVersion` (admin) alongside existing fields.
