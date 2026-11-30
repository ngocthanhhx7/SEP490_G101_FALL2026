# Route composition

service-workflow.routes.js wires session/role/CSRF middleware to template/task/review controllers. finance-source-runtime composes it and the existing Incident router. Domain decisions remain in services.

`GET /api/v1/service-areas/booking-policy` reads the active booking limits for
the public service areas page. The booking policy service selects the public fields.
