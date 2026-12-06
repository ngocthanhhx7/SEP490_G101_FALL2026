# Counter booking services

Staff / Admin correction for a paid counter basket is a transaction keyed by the original receipt. It cancels unstarted work at no charge and records accounting refunds from the paid allocations. Started work remains assigned. Staff may propose a refund for a started portion and Admin decides it on the correction panel. A pet is archived only if its creation and the paid checkout recorded the same draft.

After a switch to cash, webhook recording, cash checkout and expiration update the original VietQR intent inside their transaction. A received transfer stays in reconciliation until the basket is paid in cash or the original deadline expires. Each unapplied transfer then gets one full accounting refund. Finance source provisioning creates the unique `one_counter_vietqr_refund_per_transfer` index on counter receipt and payOS reference.

The finance storage gate requires that index by its exact name, ordered key, uniqueness and partial filter before checkout/webhook operations run. Missing or conflicting definitions fail closed; provisioning stays additive and does not replace existing indexes or refund records.

In `counter-checkout.service.js`, `expireBatch()` also settles an overdue `PENDING` counter VietQR basket once when verified payOS API-02 `PAID` evidence matches `orderCode`, `amount`, `amountPaid`, `amountRemaining === 0`, `paymentLinkId`, and `paidTransaction`, confirming all basket bookings and any grooming appointment in one transaction and treating a subsequent matching webhook as `DUPLICATE` (R3 26.3, GBR-18, GBR-51).
