# Refund service

This module implements the Staff proposal and Admin decision/manual-transfer state machine (`refund.service.js`) along with the transactional MongoDB adapter (`mongo-refund.repository.js`) and fixture isolation checks.

- `mongo-refund.repository.js` reuses the existing `refunds`, `bookings`, `users`, `financesourcecommands`, and `financesourceevents` collections inside `connection.transaction(...)`, mapping legacy `state: 'RECORDED'` cancellation refunds to the lifecycle state machine with optimistic CAS (`version`) and command idempotency.
- Fixture isolation: `COURSEWORK_SIMULATION_ONLY:` transfer/evidence references are restricted strictly to fixture bookings/customers (`403 SIMULATED_REFUND_FIXTURE_ONLY` otherwise), while fixture refunds require a `COURSEWORK_SIMULATION_ONLY:` transfer reference when confirmed (`422 SIMULATED_TRANSFER_REFERENCE_REQUIRED`). Historical real refunds stay untouched.
- `refundLifecycleModule` (`POST /api/v1/refunds/:id/decisions` and `POST /api/v1/refunds/:id/transfer-records`) is mounted in `backend/src/app.js` when `FINANCE_SOURCES_ENABLED=true` and `AUTH_ENABLED=true`. `refundProposalModule` remains injectable for standalone routes tests.
