# College ERP — Swiss Academic Design System

> **Status:** Accepted standard for all six ERP portals (`shivank-admin`, `dev-student`, `saurabh-library`, `shivank-parent`, `nishta-exam`, `yash-finance`).  
> **Reference Implementation Target:** `modules/shivank-admin` (Phase 4), followed by rollout across all remaining portals (Phase 7).

---

## 1. Design Philosophy

The College ERP interface is modeled on the **Swiss International Typographic Style** — engineered to feel like a disciplined, high-clarity institutional software system rather than a generic SaaS dashboard template.

### Core Principles
- **Swiss grid-based layouts:** Strict column alignment, predictable margins, and `1px` structural grid dividers.
- **Strong typographic hierarchy:** Information leads through scale, weight, tracking, and tabular numerals — not decorative boxes.
- **Asymmetric, disciplined composition:** Use `8fr / 4fr` or `7fr / 5fr` splits where editorial hierarchy improves scanability.
- **Generous whitespace:** Breathing room separates sections cleanly without wrapping every block in shadowed cards.
- **Functional minimalism:** Every rule, badge, and icon must carry operational meaning.

### Strictly Avoid
- Generic SaaS dashboard templates and repetitive 4-box metric card rows.
- Excessive rounded corners (`border-radius > 4px` on containers/cards/buttons).
- Gradient backgrounds, glassmorphism, or decorative illustrations.
- Emoji icons (`🎓`, `📚`, `🔔`, etc.) or inconsistent Unicode dingbats (`♙`, `♧`, `⌂`). Use crisp monochrome SVG stroke icons (`1.5px` stroke).
- Heavy drop shadows (`box-shadow` limited to modal/drawer elevation if needed, otherwise `1px` hairline borders).
- Unnecessary animations or transitions.

---

## 2. Visual Identity & Design Tokens

All portals must reference centralized CSS variables defined in `apps/web/src/styles.css` (and consumed by `shared/components/`).

### Color Tokens
| Token | Hex | Usage |
|---|---|---|
| `--bg-paper` | `#F6F5F0` | Warm Paper — primary application background canvas & secondary rail surface |
| `--bg-surface` | `#FFFFFF` | Crisp White — tables, primary content panels, dialogs, inputs |
| `--bg-subtle` | `#EEEDE7` | Muted Warm Stone — subtle hover states, inactive pills, track backgrounds |
| `--ink-primary` | `#171717` | Ink Black — primary headings, body text, active navigation labels, primary dark actions |
| `--ink-secondary` | `#52524E` | Graphite — table body copy, descriptions, secondary labels |
| `--ink-muted` | `#76756F` | Stone Grey — uppercase eyebrows, timestamps, breadcrumbs, placeholders |
| `--border-grid` | `#D9D8D2` | Grid Grey — `1px` structural borders, table hairlines, section separators |
| `--accent-red` | `#B83232` | Academic Red — **used sparingly** for primary action buttons, active left nav indicator, critical emphasis, unread alerts |
| `--accent-red-hover` | `#962626` | Hover state for primary Academic Red actions |
| `--accent-red-tint` | `#F8ECEC` | Subtle tint for critical inline banners / urgent emphasis |
| `--status-success` | `#1F6B4E` | Restrained forest green for active/approved/verified states (`#EBF3EF` tint) |
| `--status-warning` | `#9A5B13` | Restrained ochre for pending/due warnings (`#FAF2E6` tint) |

### Typography
- **Font family:** `'Inter', 'IBM Plex Sans', system-ui, -apple-system, sans-serif`.
- **Numeric discipline:** `font-variant-numeric: tabular-nums` mandatory on all metrics, tables, roll numbers, dates, and `₹` currency values.
- **Scale:**
  - **Display Page Title:** `28px` (mobile `22px`), weight `700`, line-height `1.15`, letter-spacing `-0.025em`, color `#171717`.
  - **Eyebrow / Section Overline:** `11px`, uppercase, weight `600`, letter-spacing `0.08em`, color `#76756F`.
  - **Section Heading:** `16px`, weight `600`, line-height `1.3`, color `#171717`.
  - **Body / Table Text:** `13px–14px`, weight `400` (`500` for primary cell identifiers), line-height `1.5`.
  - **Table Headers:** `11px`, uppercase, weight `600`, letter-spacing `0.06em`, color `#76756F`.

### Geometry & Elevation (Updated 2027-01-01 — Soft Swiss Paper)
- **Radius:** Refined Soft Swiss precision — `8px` (`--radius-xs`) on controls/inputs/buttons/avatars/nav items, `12px` (`--radius-sm`) on panels/cards/modals, `999px` (`--radius-pill`) on status pills & quick-jump tags.
- **Borders:** Soft hairline `1px solid var(--border-grid)` (`#E5E3DC`).
- **Shadows:** Gentle paper lift (`--shadow-soft: 0 1px 2px rgba(23, 23, 23, 0.04), 0 4px 12px rgba(23, 23, 23, 0.025)`) on panels/active nav; modals use `--shadow-modal`.
- **Scrollbars & Rhythm:** Slim `6px` transparent-track scrollbars (`scrollbar-width: thin`). Unified `36px` standard control height (`30px` compact).

---

## 3. Grid & Layout System

- **Base spacing unit:** `8px` (`4px`, `8px`, `16px`, `24px`, `32px`, `48px`).
- **Content container:** `max-width: 1440px`, padding `32px 36px 48px` on desktop (`20px 16px 32px` on mobile).
- **12-column grid:** `display: grid; grid-template-columns: repeat(12, minmax(0, 1fr)); gap: 24px;`
  - Primary dashboard split: `8` cols main editorial/operational stream + `4` cols secondary alerts/audit rail.
  - Lower operational splits: `7` cols directory/table + `5` cols activity/status or `6` / `6` balanced tables.
- **Not everything is a card:** Use horizontal `StatStrip` rows separated by vertical `1px` rules, full-bleed ruled tables, and structured editorial list rows rather than repetitive boxed cards.

---

## 4. Common ERP Application Shell (`PortalShell`)

Every portal must render inside one shared `PortalShell` component (`shared/components/`):
1. **Left Navigation Rail (`248px` fixed desktop, slide-over drawer on `<= 1024px`):**
   - **Identity Header:** Crisp square monogram mark (`2px` radius, `#171717` fill with `#FFFFFF` or `#B83232` rule) + `CampusOS` + active Portal title (e.g., `Administration`, `Student`, `Library`, `Parent`, `Examination`, `Finance`).
   - **Navigation Groups:** Uppercase `11px` group labels (`Overview`, `Management`, `Operations`, `System`).
   - **Active Item:** `2px` or `3px` solid `#B83232` left bar, `#171717` bold text, crisp `#EEEDE7` or `#FFFFFF` active background — zero glowing pills.
   - **Footer Meta:** Workspace scope / academic session badge.
2. **Sticky Topbar (`64px` height, `#FFFFFF`, `1px solid #D9D8D2` bottom rule):**
   - Left: Mobile drawer button + **Breadcrumb** (`Portal / Current Section`).
   - Center/Right: **Integrated Portal Switcher** (clean segmented/dropdown selector inside the topbar for users with multiple portal roles — never floating `position: fixed` buttons).
   - Right: Global page search input, Notification trigger (with `#B83232` unread dot), User avatar/initials, Display name + Role, and explicit Sign Out control.
3. **Page Header (`PageHeader`):**
   - Left: Uppercase eyebrow (`COLLEGE ADMINISTRATION`), Display `<h1>` title, concise subtitle.
   - Right: Primary action (`btn-primary` Academic Red `#B83232`) + secondary outline actions (`btn`).

---

## 5. Common Component System (`shared/components/`)

All six portals must import and use standardized primitives:
- `PortalShell` (Sidebar, Topbar, Portal Switcher, Mobile Drawer, Toast region)
- `PageHeader` (Eyebrow, Title, Subtitle, Actions)
- `StatStrip` & `StatCell` (Editorial horizontal strip with `1px` vertical dividers and `tabular-nums`)
- `SectionBlock` (Header with title/caption/action + `1px` hairline rule)
- `DataTable` & `FilterToolbar` & `Pagination`
- `Button` (`primary` `#B83232`, `secondary` `#171717` outline/fill, `ghost`)
- `FormField`, `TextInput`, `SelectInput`, `TextArea`
- `DialogModal` (Confirmations, forms, credential reveal)
- `StatusBadge` (Crisp rectangular/2px tag with dot/text semantic tone)
- `InlineNotice` (Info/Warning/Critical editorial banner with `3px` left accent border)
- `ChartFrame` (Minimalist Swiss bar/progress tracks with hairline axis rules)
- `EmptyState` & `LoadingState` (Structured typographic states without decorative art)
- `Icons` (Minimalist inline SVG icon set, `16px`, `1.5px` stroke, zero emojis)

---

## 6. Portal Personalities (Shared Identity, Tailored IA)

| Portal | Module | Primary IA Focus |
|---|---|---|
| **Admin** | `modules/shivank-admin` | Institutional overview, user/role governance, departments, gate passes, notifications, reports, audit logs |
| **Student** | `modules/dev-student` | Academic progress, timetable grid, attendance breakdown, assignments, exam forms, fees, library, placements |
| **Examination** | `modules/nishta-exam` | Exam schedules, seating/hall tickets, marks entry, moderation, result publication |
| **Library** | `modules/saurabh-library` | Catalog, issue/return circulation, reservations/waitlist, overdue fines, targeted resources, No-Dues clearance |
| **Finance** | `modules/yash-finance` | Fee structures, ledger/collection, receipts, library fine reconciliation, financial reporting |
| **Parent** | `modules/shivank-parent` | Strictly read-only child overview, multi-ward switcher, attendance, published results, fee & library summaries, inquiries |

---

## 7. Responsive Rules

- **Desktop (`> 1100px`):** `248px` fixed sidebar, 12-column asymmetrical grids, horizontal `StatStrip`, full data tables.
- **Tablet (`781px–1100px`):** `220px` sidebar or compact rail, 2-column or stacked asymmetrical sections, horizontally scrollable `.table-wrap` with sticky key column where appropriate.
- **Mobile (`<= 780px`):** Off-canvas sidebar drawer (`250px`), compact `56px` topbar with explicit portal switcher access, 1-column vertical stack, `StatStrip` wraps cleanly into a 2x2 hairline grid, tables collapse cleanly or provide mobile summary rows without horizontal page overflow.

---

## 8. Phased Rollout Plan

1. **Phase 1 — Inspect existing application:** Complete (`AdminPortal`, `StudentPortal`, `LibraryPortal`, `ParentPortal`, `apps/web/src/{styles.css,App.tsx,main.tsx}`).
2. **Phase 2 — Shared design-system architecture:** Establish `shared/components/` primitives + centralized Swiss tokens in `apps/web/src/styles.css`.
3. **Phase 3 — Specifications:** Typography, color tokens, 12-col Swiss grid, and component API locked in this document and `AGENTS.md`.
4. **Phase 4 — Reference implementation (`shivank-admin`):** Refactor `AdminPortal.tsx` and `AdminIntegrationViews.tsx` onto `PortalShell` + Swiss Academic tokens.
5. **Phase 5 — Responsive review:** Verify desktop (`1440px`), tablet (`900px`), and mobile (`375px`) layouts and `npm run build` + tests.
6. **Phase 6 — Finalize documentation:** Update component usage examples in `shared/components/README.md` and module memories.
7. **Phase 7 — Rollout to remaining portals:** Apply `PortalShell` + shared components to `dev-student`, `saurabh-library`, `shivank-parent`, and use them as the baseline for `nishta-exam` and `yash-finance`.
