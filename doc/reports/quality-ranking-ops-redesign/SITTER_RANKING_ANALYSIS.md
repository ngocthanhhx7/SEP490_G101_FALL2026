# PawWorldCare — Sitter Ranking Algorithm & Policy Governance Analysis

- **Primary Backend Files**:
  - `backend/src/services/sitter-matching/scoring.service.js`
  - `backend/src/services/sitter-matching/ranking-analytics.service.js`
  - `backend/src/services/sitter-matching/management.service.js`
  - `backend/src/services/sitter-matching/matching.repository.js`
  - `backend/src/models/sitter-matching.model.js`
  - `backend/src/routes/sitter-recommendations.routes.js`
- **Primary Frontend Files**:
  - `frontend/src/pages/admin/SitterRankingPolicyPage.jsx`
  - `frontend/src/pages/admin/sitter-ranking/RankingTabs.jsx`
  - `frontend/src/services/sitter-ranking-policy-api.js`
  - `frontend/src/pages/staff/dispatch-detail/DispatchScoreDetailPanel.jsx`
  - `frontend/src/utils/dispatch-format.js`

## 1. Two-Stage Dispatch Architecture (Hard Gates Before Soft Ranking)

From `pwc-sitter-matching-scheduling-rules-v1.md`, `recommendation.service.js`, and `operational-ranker.service.js`:
1. **Stage 1 — Hard Eligibility Gates**:
   - Active sitter profile & contract (`active: true`).
   - Service & pet species/maxWeight/maxPets match.
   - Area coverage (`areaCodes`) & availability window match (`windows`) + no schedule/day-off overlap (`SitterScheduleBlock`).
   - Valid route travel calculation (`extraTravelMinutes` via configured routing provider; `ROUTING_UNAVAILABLE` if routing cannot be resolved safely).
   - **Invariant**: Adjusting weights `wF..wW` can **never** make an ineligible sitter eligible.
2. **Stage 2 — 5-Factor Weighted Linear Scoring (`scoreSitter`)**:
   \[
   S_{\text{raw}} = \frac{w_F F + w_T T + w_Q Q + w_R R + w_W W}{100} \times 100
   \]
   Rounded to 1 decimal place (`Math.round(rawScore * 10) / 10`), where \(\sum w_i = 100\) and each feature \(F, T, Q, R, W \in [0, 1]\).

## 2. Exact Component Formulas Verified in `scoring.service.js`

Default weights (`DEFAULT_WEIGHTS`): `fit: 30, travel: 25, quality: 20, reliability: 15, workload: 10`.

| Factor | Default Weight | Exact Normalized Formula (`scoring.service.js`) | Inputs & Window |
| --- | --- | --- | --- |
| **F — Fit (`fit`)** | `30%` | `E = min(1, similarVisits / 20)`<br>`H = min(1, min(petHistoryCounts) / 5)`<br>`F = (20 * E + 10 * H) / 30` | `similarVisits` over 180-day outcome history (`COMPLETED`); `min(petHistoryCounts)` prioritizes the least-familiar pet in multi-pet bookings. |
| **T — Travel (`travel`)** | `25%` | `T = max(0, 1 - extraTravelMinutes / 60)` | Insertion road travel overhead in minutes (`extraTravelMinutes`). Zero overhead = `1.0`; `>= 60` min = `0.0`. |
| **Q — Quality (`quality`)** | `20%` | `A = (45 + ratingSum) / (10 + ratingCount)`<br>`Q = (A - 1) / 4` | Verified 180-day `COMPLETED` outcomes with `rating` (`1..5`). Bayesian smoothing with prior mean `4.5★` (`45 / 10`). |
| **R — Reliability (`reliability`)** | `15%` | `C = (19 + completed) / (20 + completed + faults)`<br>`P = (9 + onTime) / (10 + onTime + late)`<br>`R = 0.6 * C + 0.4 * P` | 90-day outcomes. Uses `SITTER_FAULT` (excludes `EXCUSED`) for `faults` and boolean `onTime` for punctuality. Offer declines are never penalized here. |
| **W — Workload (`workload`)** | `10%` | `W = max(0, 1 - busyMinutes / 480)` | Existing daily busy minutes (service + travel + buffer) relative to an `8h` (`480` min) reference day. |

### History Sufficiency Indicator (`confidence`)
- `ESTABLISHED`: `completed >= 20 && ratingCount >= 10` (rendered in UI as `Đủ dữ liệu lịch sử`).
- `LIMITED_HISTORY`: below threshold (`Ít dữ liệu lịch sử`).
- **Important distinction (`RANK-03`)**: This indicator is a sample-sufficiency threshold alerting operators to small-sample shrinkage toward the Bayesian prior—it is **not** a statistical confidence interval or p-value.

## 3. Simulation Sandbox & Counterfactual Boundaries (`RANK-01`, `RANK-02`)

1. **Read-Only Execution**: `POST /api/v1/ai/admin/ranking-policies/simulate` runs `scoreSitter()` against active `SitterMatchingProfile` records and real `aivisitoutcomes` aggregations inside MongoDB without writing to `bookings`, `visits`, `employeevisitoffers`, `airankingpolicies`, or `aivisitoutcomes` (verified by automated integration test assertions before/after counts).
2. **Counterfactual Limitation**: Re-ranking existing sitter profiles under candidate weights measures **formula sensitivity** and rank delta (`rankBefore -> rankAfter`, `scoreDelta`). Consistent with counterfactual risk analysis (Swaminathan & Joachims, 2015), offline simulation alone **cannot claim** real-world completion rates, on-time rates, or revenue would improve until observed post-deployment. The UI renders this explicit limitation notice on the Simulation tab.
3. **Immutable Versioning & Rollback**:
   - `GET /api/v1/ai/admin/ranking-policies` lists all versions sorted newest-first along with `activeVersion` and `nextVersion`.
   - `POST /api/v1/ai/admin/ranking-policies/:version/approve` transitions `DRAFT -> APPROVED` atomically and audits the approver (`approvedBy`, `approvedAt`).
   - `POST /api/v1/ai/admin/ranking-policies/:version/rollback` never mutates historical records; it clones weights from `:version` into a brand-new `APPROVED` document at `nextVersion` with mandatory `reason`.

## 4. Parameter Design Transparency & Operational Recommendations

Constants `20`, `5`, `60`, `480` and Bayesian priors `(45, 10)`, `(19, 20)`, `(9, 10)` are current heuristic policy parameters documented in the Weights & Formula tab along with an interactive **Bayesian Q Sensitivity Calculator** so admins understand how prior shrinkage dampens 1–2 extreme ratings before tuning `wQ`. Operational diagnostics in `ranking-analytics.service.js` deliberately advise checking data coverage, travel friction, and schedule blocks alongside weights rather than assuming every dispatch issue is solved by weight changes alone.
