# Data Impact, Schema & Compatibility Audit

**Audit Mode:** Read-only inspection against disposable synthetic MongoDB 8.0.34 replica set (`provisionDemoCatalog`) + static storage contract verification (`inventory-storage-profiles.js --verify`).
**Production / VPS Status:** Untouched (`0` production reads/writes executed by automated test or audit scripts).

## 1. Schema Verification (`inventory-storage-profiles.js --verify`)
- **Command:** `node backend/scripts/database/inventory-storage-profiles.js --verify`
- **Source Commit Baseline:** `34f75d73bfb26ba4362d33aa8e985fa2b616f435`
- **Result:** `verification.passed = true`, `drift = []`.
- **Single Model Addition:** `GroomingAppointment.pets[].careNote` (`type: String, maxlength: 500`, optional field on existing embedded subdocument under `strict: 'throw'`). No new MongoDB collections were created.

## 2. Read-Only Baseline Audit Output (Synthetic Catalog)
- Inspected 12 provisioned collections (`services: 14`, `serviceversions: 14`, `servicepriceversions: 14`, `servicepolicyversions: 14`, `aipricingpolicies: 14`, `aitraits: 10`, `systemsettingversions: 1`, `catalogprovisioningruns: 4`, `customeraddresses: 0`, `pets: 0`, `aibreeds: 0`, `petcarecommands: 0`).
- Verified `isAddressWithinOperationalCoverage()` against 3 synthetic address boundary fixtures:
  1. `28 Cầu Giấy, Hà Nội` (`DISTRICT_CAU_GIAY`, `[105.79, 21.03]`) -> `withinCoverage: true`
  2. `Phường Buôn Ma Thuột, Tỉnh Đắk Lắk` (`DISTRICT_CAU_GIAY`, `[108.0378, 12.6667]`) -> `withinCoverage: false` (`422 ADDRESS_OUT_OF_SERVICE_AREA`)
  3. `Spoofed Hanoi coordinates + Đắk Lắk province text` (`HANOI_CAU_GIAY`, `[105.81, 21.02]`) -> `withinCoverage: false` (`422 ADDRESS_OUT_OF_SERVICE_AREA`)

## 3. Legacy Data & Backward Compatibility
- **Visits without `careInstructions` or `snapshots.serviceTasks`:** Checkout retains exact legacy `checklistItems` shape (`service-scope`, `pet-condition`) and omits `currentInstructionVersion` until post-checkout updates occur, keeping `fe13`/`fe14`/`visit-care-instructions` runtime behavior intact.
- **Visits with legacy `snapshots.care.customerInstructions`:** `extractVisitCareInstructions()` surfaces fallback custom task notes so sitters and customers still see pre-existing freeform notes after rollout.
- **Historical Đắk Lắk / non-Hanoi display records (`BOOK-02`):** Existing persisted bookings remain immutable (no destructive backfill required); frontend `formatBookingAddress()` suppresses contradictory `(Hà Nội)` province suffixes on display while backend hard-blocks new out-of-bounds address writes, quotes, pickups, and checkouts.
- **Legacy custom tasks stored with `required: true` (`CARE-02`):** `additionalCareChecklist()` and `visitChecklistRequirements()` exclude custom tasks from mandatory `checklistItemIds`, ensuring no sitter check-out or payroll settlement is blocked by non-SOP customer notes.

## 4. Rollback Safety
- No collection drops or destructive schema rewrites exist. Reverting the commit leaves optional embedded `pets[].careNote` fields ignored cleanly if needed, with zero impact on financial ledgers, settlements, or completed visit histories.
