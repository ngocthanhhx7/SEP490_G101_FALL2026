# Customer visit tracker

UC-78 shows the owner's current visit and saved execution milestones in a three-tab workspace (`Tiến độ`, `Ảnh`, `Thông tin`), distinguishing latest care activity timestamps from page refresh (`asOf`) timestamps, separating completed vs skipped task counts via `careSummary`, surfacing check-in/out evidence and customer notes across active and completed states, and keeping sitter support/incident actions immediately accessible. Its read adapter uses the shared API client. The polling hook pauses on hidden tabs and stops at terminal states. A ready report uses the booking owner's full-height mobile-friendly report dialog and private evidence reader.
UC-87/UC-72: Booking Details can open the assigned sitter's existing profile
disclosure. A fresh owner-scoped read shows at most ten recent ratings (stars,
date and optional comment), without reviewer names or private identifiers.

The live dog walk panel stays above all three tabs and only mounts with the walk capability.
