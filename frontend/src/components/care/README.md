# Care components

This directory contains reusable care-instruction UI components shared between the pre-checkout booking flow (`ServiceBookingPage.jsx`) and the post-booking care-instructions management page (`BookingCareInstructionsPage.jsx`).

- `CareInstructionsEditor.jsx`: Shared presentation and editing controls for per-visit care instructions. It separates read-only Admin-locked service SOP tasks from optional customer supplemental requests (`customTasks`, always locked to non-mandatory), displays service-tailored prompts from `utils/service-care-prompts.js`, enforces non-mandatory safety boundaries for medication references, and scopes `homeAccessNote` visibility rules cleanly without altering server pricing or authorization.
- `care-instructions-editor.css`: Scoped layout and typography styles for the care instructions editor cards, badges, task lists, and responsive confirmation summary.
