# PawWorldCare — Ranking & Review Data Quality Report

- **Target Collections Analyzed**:
  - `aivisitoutcomes` (`SitterVisitOutcome` in `backend/src/models/sitter-matching.model.js`)
  - `reviews` (`CustomerVisitReview` in `backend/src/models/customer-review.model.js`)
  - `productratings` (`ProductRating` in `backend/src/models/product.model.js`)
  - `aisitterprofiles` (`SitterMatchingProfile`), `airankingpolicies` (`SitterRankingPolicy`)

## 1. Provenance & Write Integrity Controls

1. **Deduplication on Outcomes (`aivisitoutcomes`)**:
   - Unique index on `{ visitId: 1 }` prevents duplicate outcome rows per care visit.
   - Inside `mongo-customer-review.repository.js` (`createReview`), creating a `CustomerVisitReview` writes the paired `SitterVisitOutcome` inside a snapshot MongoDB transaction (`uow.run`) and throws `OUTCOME_RECONCILIATION_REQUIRED` (`409`) if an unlinked outcome conflict occurs.
2. **Training Provenance Segregation**:
   - Review-generated `SitterVisitOutcome` records set `provenance.trainingEligible = false` and `sourceRef = 'CUSTOMER_REVIEW'`.
   - Runtime sitter ranking runs strictly under `rankingSource: 'EXPLAINABLE_RULES'` (`scoring.service.js`), with zero live ML model weights in production.
   - The **Chất lượng dữ liệu** tab in `/admin/sitter-ranking` exposes exact counts of `trainingEligible: false` outcomes so operators know which records are synthetic/review fixtures vs eligible training samples.
3. **`EXCUSED` vs `SITTER_FAULT` Isolation**:
   - Verified in `ranking-analytics.service.js` and `matching.repository.js`: `EXCUSED` outcomes are excluded from `faults` denominators when computing Completion / Fault Rate KPIs and Reliability `C = (19 + completed) / (20 + completed + faults)`.

## 2. Missingness, Zero vs No-Data, and Bias Analysis

| Metric / Field | Handling in Analytics (`ranking-analytics.service.js`) | Bias / Operational Risk & Mitigation |
| --- | --- | --- |
| **Missing `rating` on `COMPLETED` outcomes** | `ratingCoveragePct = ratingCount > 0 ? ... : null` (`N/A` if `completed === 0`). Denominator is `completed` outcomes, never zero-filled as `0★`. | Unrated visits do not drag down average score `A`, but low rating coverage (`ratingCoveragePct`) reduces signal precision for `Q`. Exposed explicitly in Overview KPIs & Data Quality tab. |
| **Missing `onTime` on `COMPLETED` outcomes** | `punctualityCoveragePct` counts outcomes where `typeof onTime === 'boolean'`. Null `onTime` is tracked in `missingOnTimeOnCompleted` and excluded from the punctuality denominator. | Missing check-in telemetry would silently inflate or deflate punctuality if zero-filled; UI renders numerator/denominator (`onTimeCount / punctualityKnownCount`) and `N/A` when denominator is `0`. |
| **Cold-Start / New Sitter Bias** | Bayesian priors `A = (45 + ratingSum)/(10 + ratingCount)`, `C = (19 + completed)/(20 + completed + faults)`, `P = (9 + onTime)/(10 + onTime + late)` pull small samples toward `(4.5★, 95% completion, 90% on-time)` rather than volatile `0%` or `100%`. | Admins and Staff see explicit `ESTABLISHED` vs `LIMITED_HISTORY` (`completed >= 20 && ratingCount >= 10`) tags so a sitter with 1 lucky 5★ visit is distinguished from an established sitter. |
| **Counter / Hidden Bookings (`counterProfileHidden`)** | `mongo-customer-review.repository.js` filters `counterProfileHidden: { $ne: true }` on all Customer, Pet Sitter, Staff, and Admin review queries. | Prevents walk-in / unlinked counter records from leaking into public customer/sitter views or biasing automated review statistics. |

## 3. Data Quality Checkpoints Verified by Tests

- `backend/tests/integration/sitter-ranking-management.test.js`: Verifies exact numerator/denominator calculation on mixed `COMPLETED`, `SITTER_FAULT`, `EXCUSED`, missing `onTime`, and `trainingEligible: false` fixture outcomes.
- `backend/tests/integration/quality-reviews.test.js`: Verifies `counterProfileHidden` exclusion on `GET /api/v1/reviews/:reviewId`, `GET /api/v1/reviews/sitter/me`, and `GET /api/v1/reviews/admin`, and confirms cross-role KPI aggregation matches stored rows without fabrication.
