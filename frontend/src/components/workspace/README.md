# Shared Workspace Pattern Components

This directory provides canonical Level 3 workspace patterns shared across operational and management roles (`Admin`, `Staff`, `Sale Staff`, and `Pet Sitter`), styled by [`workspaces.css`](../../styles/workspaces.css) and [`tokens.css`](../../styles/tokens.css):

- `PageHeader`: Unified workspace page heading (`h1` at `26px/700` desktop, `22px/700` mobile in `Nunito`), optional description, and right-aligned action slots.
- `NavigationTabs`: Underline tab bar (`role="tablist"`) for switching between major sub-views within a workspace.
- `StatusFilter`: Rectangular status filter chips (`8px` radius, `#eae0f5`/`#49267d` selected state) with optional item counters.
- `SegmentedControl`: Compact pressed-state toggle (`aria-pressed`) for switching period ranges or view modes (e.g., `Danh sách` / `Lịch ngày`).
- `StatusBadge`: Read-only semantic status badges (`neutral`, `success`, `warning`, `danger`, `info`, `purple`).

Import named exports from `index.js`. Business logic, API calls, and route registration stay outside this folder. See [design-system-standardization-2026-12-13.md](../../../../doc/ui-ux/design-system-standardization-2026-12-13.md).
