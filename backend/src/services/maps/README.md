# Location Search

`map-render.service.js` proxies the fixed Vietmap street style, dated vector tiles,
fonts and sprites through authenticated read-only `/api/v1/maps/render/*` endpoints.
It uses the separate backend `VIETMAP_TILEMAP_KEY`, rewrites resource URLs to the
same origin, rejects arbitrary hosts/paths/query strings and caps body size/time.
Rendering has a separate 600 requests/account/minute budget; GET render assets use a dedicated
600 requests/IP/minute limit instead of the general API budget. Responses are private/no-store. Configure provider quotas too.
A missing Tilemap key does not disable Search/Place/Matrix.

`location-search.service.js` owns bounded Google geocoding and Vietmap v4 search with
selected-place resolution, not saved customer addresses. Search and route providers are
configured separately; no automatic cross-provider paid fallback is performed.
Address search defaults to Vietmap. Set both `MAPS_SEARCH_PROVIDER` and
`MAPS_ROUTING_PROVIDER` to `vietmap` to use only the Vietmap REST key; Google
credentials/billing are optional and no Google API is called in this configuration.
Suggestions return at most five labels and GeoJSON-order coordinate pairs. Selected places
and authenticated POST `/api/v1/maps/reverse` return `commune` when the provider supplies it.
An `areaCode` is returned only for a unique enabled COMMUNE with the same commune and province
names in the service-area catalog; unsupported or ambiguous communes return `null`.
Before a commune registry is provisioned, the existing enabled CITY coverage may supply
the operational `areaCode` while `commune` still displays the provider's ward name.
This compatibility path never overrides closed or ambiguous communes in a configured registry.
Reverse lookup accepts `{ coordinates: [longitude, latitude] }` and preserves the selected pin.
The customer address form displays the resulting location and commune read-only, requires a
contact phone and still requires explicit owner confirmation. No booking or assignment is created.
Provider errors are sanitized and provider responses are not cached here.

Composition is in `routes/maps.routes.js`; authenticated POST requests require CSRF and are
limited to ten per account per minute per application instance, in addition to the global limit.
Multi-instance deployment needs a shared rate-limit store and provider account quotas.
Server REST keys are never returned to the browser. See the
[Google Maps / Vietmap setup guide](../../../../doc/deployment/google-goong-maps.md).

`vietmap-pool.js` accepts up to two optional, comma-separated authorized standby keys
per primary (`VIETMAP_REST_API_KEY_BACKUPS`, `VIETMAP_TILEMAP_KEY_BACKUPS`). A primary
is required. HTTP 423 blocks that key for the affected API for 15 minutes by default;
HTTP 429 pauses that API across keys for one minute by default. Retry-After takes
precedence. Other failures do not rotate. Cooldowns are per process, within the
original request deadline. See [Vietmap error codes](https://maps.vietmap.vn/docs/map-api/errors/).
