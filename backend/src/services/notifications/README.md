# Notification services

This directory contains the recipient-scoped notification domain port. `notification.service.js` validates safe projections, read receipts, idempotent event publication and opt-in web-push subscriptions. It does not own Mongo schemas, provider credentials, or application route registration; P01/P34 supply those integration ports.

`markAllRead` marks every unread notification of the signed-in recipient that
was created up to the server clock at request time; later notifications stay
unread. Repeating an operation key returns its original cutoff and acknowledgement;
a new gesture uses a new key. Read-all receipts share the existing event store,
use a namespaced ID and expire after 30 days. Publication events have no expiry.

`mongo-notification.repository.js` supplies durable list/read/event storage,
signed scope/filter-bound pagination and snapshot-consistent unread counts.
Runtime composes the authenticated router; missing list storage is unavailable.
Checkout writes a booking-created Customer notification in its transaction.
`scheduling-notifications.service.js` writes invitation/response/rescheduling
messages in the domain transaction. `domain-notifications.service.js` handles
verified payment/reconciliation, payroll events, application decisions and care
check-in/out. Stable event/recipient ids prevent duplicate messages; rollback
removes both domain changes and notifications. Account-wide messages use null
role and remain recipient scoped. No private financial detail is copied into
notification text. Preferences, email/SMS and web-push delivery remain separate
provider gates and are not established by the in-app centre.


When Web Push is enabled, the worker polls bounded, recipient-scoped unread
projections for opt-in sessions. It sends a generic device alert and leaves
notification details in the authenticated notification centre.

`visit-email.service.js` delivers email for withdrawal and cancellation events
after the notification transaction commits. It claims due rows atomically,
resolves the current verified contact, and uses the existing SMTP adapter. It
retries definite transient failures and preserves an unknown acknowledgement
for an expired send lease. The inbox API continues to return only its public
notification fields.

Web Push follows the same explicit device opt-in for all active sessions, including seeded accounts. Only generic reminders and eligible opaque receipt IDs may reach the lock screen. Email, SMS and payment isolation remain separate.
