# Counter booking services

Staff / Admin correction for a paid counter basket is a transaction keyed by the original receipt. It cancels unstarted work at no charge and records accounting refunds from the paid allocations. Started work remains assigned. Staff may propose a refund for a started portion and Admin decides it on the correction panel. A pet is archived only if its creation and the paid checkout recorded the same draft.

An unavailable-provider cash switch cancels the old QR basket and releases its work.
A verified transfer to that abandoned code is refunded in full whether it arrives
before, during or after the replacement cash checkout; collecting cash is not a
precondition for refunding a cancelled QR basket. The webhook rechecks this state
inside its reconciliation transaction if classification raced with the switch.
Existing payment/reference commands deduplicate the receipt and refund.
