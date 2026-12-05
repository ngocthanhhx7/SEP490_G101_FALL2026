# Public policies

P45 owns the approved-only public policy index/article UI and reusable policy links for related journeys.

## Integration

- `publicPolicyRouteElements` exports React Router elements for `/policies`, `/policies/:slug` and legacy `/policies/:slug/:version`. Versioned bookmarks redirect to `/policies/:slug` (dropping stale section anchors); public pages and dialogs always open the current approved, effective, unexpired policy, without fixed-version links. `App` mounts the fragment outside `RequireSession` so guests can open it.
- The policy routes use the public site layout on desktop and the existing app header and tabs on phones. Article sections keep stable fragment IDs, including when a policy loads asynchronously.
- `PolicyContextLinks` accepts `registration`, `booking`, `account` or `sitterApplication` and links to the canonical current path for each policy. A direct old `policy-version` modal query is removed and ignored. Pages and dialogs refresh the live catalog when opened; they never render old versions on public UI. Missing/unapproved policies display a publication-pending state without showing draft copy.
- P45 links registration consent to Terms, Privacy and OTP placeholders. Booking, account and sitter application screens are not available on this baseline; P34 or their page owners must add `PolicyContextLinks` when those screens are integrated. Registration consent cannot be treated as complete until the approved Terms and Privacy versions are available.

## Content and status

UC-09's separate `/policies/purchase` page summarizes the five R3 purchase rules. It reads the active operational values from `GET /api/v1/public/purchase-policy`; it is not an invented approved legal-document version and is not inserted into the approved-only policy catalog. Missing or malformed operational data shows a retry state.

Product Checkout (UC-62) opens the standalone purchase policy in a new tab through `PolicyContextLinks` (`productOrder`), preserving the checkout form and the existing account-policy dialogs. The faulty-product report window is read again whenever the purchase page opens or reloads, not copied into legal text.

The UC-56 product-detail policy link carries the product ID in router state.
The purchase article's Quay lại link and compact header return to that exact
product. Footer, direct links and checkout continue to show Tất cả chính sách.
The shared navigation helper accepts only a valid product ID and the purchase route.

`policy-catalog.js` is an approved-only empty fallback. Runtime data comes from `/api/v1/public/public-policies`, which returns only approved, effective, unexpired records with approval metadata. The 12 synthetic draft articles are isolated in `frontend/tests/fixtures/policy-draft-catalog.js`; public application code does not import that fixture. Draft routes display only a generic unpublished state, and unknown slugs display the in-app not-found state. The fixture is not the P17 Admin policy manager or a P01 DTO/API. Unresolved fees, legal language, coverage, deadlines and provider behavior remain pending approval.

Backend registration and sitter application submissions must still validate the latest effective Terms and Privacy IDs and persist their exact `policyConsents`. Historical policy records and saved booking/service conditions remain unchanged for audit; the public API can still read historical records directly, but public UI never links to them.

The UI follows the P04 token/component contract, but no P45 Figma frame was supplied or inspected; treat layout as provisional. See [content scope and integration gates](../../../../../doc/requirements/p45-public-policy-content-v1.md).
