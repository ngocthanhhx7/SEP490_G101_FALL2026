# PawWorldCare — Release Readiness Assessment

- **Target Branch**: `feature/quality-ranking-ops-redesign` -> PR to `develop`
- **Production Deployment Target (Not Triggered in This Task)**: EC2 (`https://pawworldvn.shop/`)
- **Author**: Nguyễn Ngọc Thành (`ngocthanhhx7`)
- **Independent Reviewer**: Nguyễn Hữu Anh Nhật (`anhnhat432`)

## 1. Release Gates & Operational Posture

| Gate | Status / Requirement | Notes |
| --- | --- | --- |
| **Package Architecture (`check:architecture`)** | Evaluated on branch head | Enforces clean dependency flow (`routes -> controllers -> services -> models`). |
| **Database Schema/Index Drift (`inventory-storage-profiles.js --verify`)** | Evaluated on branch head | Must report `passed: true, drift: []`. Zero schema migrations required. |
| **ESLint (Backend & Frontend)** | Evaluated on branch head | Must pass with zero errors. |
| **Production Build (`frontend` Vite build)** | Evaluated on branch head | Must bundle cleanly without warnings/errors blocking production output. |
| **Backend & Frontend Automated Suites** | Executed across affected & regression suites | Covers BOLA/RBAC, cursor pagination, `scoreSitter` golden vector, policy lifecycle, navigation IA, typography isolation. |
| **Real Chromium UI Check (5 Roles × 5 Viewports)** | Mandatory pre-commit verification | Executed against local built server + synthetic `MongoMemoryReplSet` fixture (`320`, `390`, `768`, `1024`, `1440px`). |
| **Production Cutover & External Providers** | `NOT EXECUTED` (per task scope) | Never auto-deploy to VPS/EC2 or touch `.env` secrets. Production rollout happens only after `develop` -> `main` review gates and EC2 cutover verification. |

## 2. Explicit Scope Boundaries & Residual Risks

1. **Counter / Walk-In Reviews (`REV-03`) & Separate `SERVICE_VISIT` Target (`REV-06`)**: Kept safely gated behind `counterProfileHidden` / `ratingCounterOrderNotAllowed` / `{ visitId, direction }` unique indexes until BA formally approves SRS changes.
2. **Routing Matrix Provider (`OSRM` / `VietMap`) in Local Simulation**: Local simulation and unit/integration checks run with `SYNTHETIC` routing (`extraTravelMinutes` parameter) where live external traffic API keys are disabled; travel-duration formula `(T = max(0, 1 - t/60))` stays identical.
3. **Production Acceptance**: `https://pawworldvn.shop/ready` verified read-only as `200` at baseline; no production changes were pushed during this task.
