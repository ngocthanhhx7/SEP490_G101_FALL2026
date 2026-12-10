# Customer visit tracker

Read-only projection for UC-78. The service checks booking ownership and current
visit membership before reading execution milestones, the assigned sitter and
published ratings. During active care, it returns recorded tasks visible to the
customer, with their pet and private image references. The existing private image
route authorizes each read. No image bytes, address access notes or location
history are returned. The route is mounted by the customer read runtime with
booking checkout.

UC-87/GBR-48 and UC-72: an owner may read up to ten recent published
role-scoped customer-to-sitter reviews in an approved assigned sitter profile,
including Staff-closed visits, along with `completedVisitsCount` and `hasAvatar`
on `sitter`. The owner may stream the assigned sitter's private avatar via
`GET /api/v1/bookings/:bookingId/visits/:visitId/sitter-avatar` (`image/jpeg`,
`Cache-Control: private, no-store`, `404` for other customers, Staff/Admin,
or cancelled/unassigned visits); no public URL is ever returned. The projection
contains stars, date and comment only, never reviewer identity or private
verification metadata. The directory offers the same bounded anonymous ratings
to Customers with a current assigned visit in their own booking; it does not
broaden profile access.
