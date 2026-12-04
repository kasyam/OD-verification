# PRICE 3.0 Helper (`v2.5.0`)

A local Manifest V3 Chrome Extension overlay for **Kerala PWD PRICE 3.0** (`https://price3.kerala.gov.in/price3_pwd/*`). It adds automated work/bill scanning, M-Book and agreement-period tracking, deactivated DPR and multi-activity reconciliation, an Activity-wise / File-wise Project Register & Report Builder, and an inline/modal **RE Helper** for Revised Estimate diagnostics, To Be Executed (TBE) editing, and Draft e-MBook management.

---

## Features

### 1. Work Table Overlay & Bill/M-Book Diagnostics (`overlay.js`, `extractor.js`)
- **Automated Portal Scanning**: Scans work rows (`getworkfiledetails.pro`, `showbilllist.pro`, `work_component_analysis.pro`, `mbook_view.pro`, `addattribute_view.pro`, `addattribute_constituency_view.pro`, `generatedraft.pro`, `loa.pro`, `calleagreement.pro`, `negotiatedetilsview.pro`, `posttendermain.pro`, `bidderview.pro`, `handoverhistory.pro`) using sequential FIFO `price_token` (`GTOKEN`) rotation.
- **Targeted Rescans & Queue Controls**: Includes toolbar actions (`Scan All / Resume`, `Sync Missing Details`, `Rescan`, split `Rescan Filtered` with a target-field picker popover, `Pause`, `Export`, `Clear`) plus page-size controls (`10` / `50` / `100` / `All`).
- **Status Classification & Filtering**:
  - Filter pills for `all`, `final`, `not_final`, `open_mbook_75`, `mbook_closed_no_final`, `has_part`, `part_only`, `nobill`, `dpr`, `manually_archived`, `missing_details`, and `unscanned`, alongside an activity filter.
  - Excludes `Draft` bills from billed totals and finalization checks.
  - Detects deactivated estimate/component nodes across ancestors and descendants, excluding deactivated DPR stubs (`stageName = "DPR"`) from active tracking while keeping them viewable in the drawer.
- **Non-Composite Multi-Activity Finalization & Auto-Reconciliation**:
  - Works with multiple independent activities remain **Active** (`Partial Final (X/Y)`) until every trackable non-archived execution activity is finalized and submitted.
  - Automatically reconciles `active_works` and `archived_works` IndexedDB stores on startup (`ARCHIVE_RECONCILE_VERSION = 2`).
- **Agreement Period Fill Bar & Financial Status**:
  - Displays a `0–150%` fill bar behind Due Date badges for active unfinalized components with non-closed M-Books (Green `≤ 50%`, Yellow `≤ 75%`, Orange `≤ 100%`, Red `> 100%`).
  - Computes **Financial Status** as billed amount and percentage relative to component TS Amount adjusted for negotiated rate / tender variation.

### 2. Details Drawer, Milestones & Manual Archiving (`overlay.js`, `db.js`)
- **Slide-Over Details Drawer (`#p3h-drawer`)**: Shows extracted AS/TS, Agreement, Contractor, and Constituency metadata, component/activity cards, and bill breakdowns.
- **User Tracking & Milestone Chronology**: Edit Status of Work, Extensions, and log timestamped physical progress and status updates in an interactive chronology timeline.
- **Manual Archive & Restore**: Manually archive cancelled, abandoned, or superseded works or individual activities (with reason and timestamp) and restore them anytime.

### 3. Project Register & Report Builder (`register.js`)
- **View Modes & Scopes**: Switch between **Activity-wise** (flat numbered activity rows) and **File-wise** (expandable activity sub-rows) across `active`, `archived`, `manually_archived`, and `all` scopes.
- **Composite Work Consolidation**: Lists active composite components when no Composite Final Bill exists, and consolidates to the Composite Final row once generated to avoid double-counting.
- **Advanced Filtering & Columns**: Search box, `Open M-Book ≥ 75% Period` quick pill, 5 multi-select filters (`billCategory`, `activity`, `constituency`, `contractor`, `scheduleStatus`), date-field range filter, customizable column order/visibility, and column presets (`standard`, `agreement_schedule`, `sanctions`, `all`).
- **Exports & Backups**: Per-report exclusion checkboxes, CSV export, CSP-safe Print/PDF report rendering, and full JSON database backup/restore.

### 4. RE Helper & TBE / Draft e-MBook Editor (`re-batch.js`)
- **Inline Toolbar & Chips**: Injects **RE Helper** (`#p3h-re-batch-btn`) and **Load DPR & MBook** (`#p3h-re-helper-btn`) directly onto the Revised Estimate Preparation page to show inline DPR, e-MBook, and deviation chips per spec item.
- **RE Helper Modal (`#p3h-re-modal-overlay`)**:
  - Heading switcher (`‹` / `›` / dropdown) across RE headings, search, and diagnostic filters (`all`, `doubled`, `excess`, `savings`, `tbe_gt_0`, `mbook_issue`, `extra`).
  - Range/bulk selection (`All`, `None`, `Invert`, `Doubled`, `MBook ≥ DPR`, `TBE > 0`, plus Shift+Click range selection).
  - Read-only **Check TBE** pre-scan, inline flat **To Be Executed (TBE)** editing applied on blur or `Enter`, **Split-Up Card** (`#p3h-re-split-card`) for multi-row measurement heads, per-row `✕` delete, `Clear Selected TBE`, and `Stop` / `Retry Failed` controls with CSRF-safe sequential execution and retries.
  - Clickable **AE Pending** e-MBook badge to inspect, edit, or delete live `0%` check-measured Draft e-MBook entries (`newrightmeasurement_pending.pro`, `mbookmeasurementedit.pro`, `updateMeasurementsEmbook.pro`, `delete_measurement_common.pro`) with explicit live-MBook confirmations, without altering AE-accepted e-MBook measurements.
  - Automatically refreshes the portal RE table via `page-bridge.js` after modifications.

---

## Architecture

The extension enforces strict **Manifest V3 world isolation** across three execution contexts:

```mermaid
flowchart LR
    subgraph MAIN["MAIN World (page-bridge.js)"]
        DT["Portal jQuery DataTables & GTOKEN / CURHEADID"]
    end

    subgraph ISOLATED["ISOLATED Content Scripts (Eager + On-Demand)"]
        UI["overlay.js (Eager) -> lazy import() register.js / re-batch.js"]
        EXT["extractor.js + work-analyzer.js"]
        DBClient["db-client.js (Thin RPC Client) + shared.js"]
    end

    subgraph SW["MV3 Service Worker (background.js)"]
        RPC["Allowlisted RPC_HANDLERS + work-analyzer.js"]
        IDB[("IndexedDB: p3h_price_db (v5) via db.js")]
    end

    MAIN <-- "CustomEvents (JSON payloads)\np3h:bridge:req / p3h:bridge:res\np3h:dt:draw / p3h:re:refreshed" --> UI
    UI --> EXT
    UI --> DBClient
    DBClient <-- "chrome.runtime.sendMessage\n(P3H_DB_RPC)" --> RPC
    RPC --> IDB
```

### IndexedDB Schema (`p3h_price_db`, `DB_VERSION = 5`)
| Object Store | Key Path | Indexes |
| --- | --- | --- |
| `active_works` | `fileId` | `constituency`, `categoryKey`, `agreementDateIso`, `completionDateIso`, `extendedCompletionDateIso`, `isManuallyArchivedIdx`, `hasManualArchiveIdx`, `updatedAt` |
| `archived_works` | `fileId` | Same indexes as `active_works` |
| `settings` | `key` | — |
| `re_helper_cache` | `cacheKey` | `reEstId`, `lastAccessedAt` (LRU-capped to last 5 RE projects) |

---

## Repository Structure

```text
.
├── AGENTS.md                        # Repository engineering & MV3 isolation rules
├── README.md                        # Project documentation (this file)
└── chrome-extension/
    ├── manifest.json                # MV3 manifest (v2.5.0, MAIN + ISOLATED content scripts)
    ├── background.js                # Service worker hosting allowlisted P3H_DB_RPC handlers
    ├── page-bridge.js               # Zero-global MAIN-world bridge for DataTables, GTOKEN, RE refresh
    ├── shared.js                    # Pure shared utilities (escapeHtml, csvEscape, cleanSingleLine, formatInr, regex cache)
    ├── db-client.js                 # Thin ISOLATED-world RPC client & pure record/archive helpers
    ├── db.js                        # Service Worker IndexedDB host, indexed queries & O(1) RE LRU cache
    ├── work-analyzer.js             # Pure work classification, schedule & financial status analyzer (SW + CS)
    ├── extractor.js                 # Portal HTML/JSON parsers (memoized per batch) & GTOKEN wave fetcher
    ├── register.js                  # Lazy-loaded Project Register modal, filters, CSV export & Print/PDF builder
    ├── re-batch.js                  # Lazy-loaded RE Helper modal, inline DPR/MBook chips, TBE & Draft e-MBook editor
    ├── overlay.js                   # Main portal table toolbar, filter pills, MutationObserver & Details Drawer
    ├── overlay.css                  # Scoped UI styles for toolbar, badges, drawer, register & RE modal
    ├── README.md                    # Extension-specific release summary
    └── tests/
        ├── verify_v2.mjs            # Standalone Node.js test runner (no external dependencies)
        ├── helpers/                 # Shared VM runner & minimal DOM/IndexedDB shims
        └── suites/                  # Modular test suites (01-05)
```

---

## Installation

1. Open Google Chrome and navigate to `chrome://extensions`.
2. Enable **Developer mode** (top-right toggle).
3. Click **Load unpacked** (or click the **Reload** icon on the existing card when upgrading) and select the [`chrome-extension`](chrome-extension/) directory.
4. Open or reload `https://price3.kerala.gov.in/price3_pwd/*` while logged in to activate the toolbar and helpers.

---

## Testing & Development

### Running Tests
Requires **Node.js 24+** (uses built-in `node:assert/strict` and `createRequire` with a lightweight `MiniElement` DOM parser; zero `npm` dependencies):

```bash
node chrome-extension/tests/verify_v2.mjs
```

A passing run prints:
```text
ALL_P3H_V2_UNIT_TESTS_PASSED
```

### Key Development Invariants (from [`AGENTS.md`](AGENTS.md))
- **MV3 World Isolation**: Keep [`page-bridge.js`](chrome-extension/page-bridge.js) zero-global in `MAIN` world (guarded by `document[Symbol.for('p3h.pageBridge.v1')]`), communicating solely via `p3h:bridge:req`, `p3h:bridge:res`, `p3h:dt:draw`, and `p3h:re:refreshed` `CustomEvent`s with JSON-stringified payloads.
- **DataTables Instance Identity**: Never compare `jq(table).DataTable()` wrapper instances (`dt`); compare `table` and `dt.settings()[0]` inside `dt:ensure`.
- **MutationObserver Scope**: Keep `#pt-file_table_list`, `.dataTables_wrapper`, and `.p3h-*` containers excluded in [`overlay.js`](chrome-extension/overlay.js); handle table redraws via `p3h:dt:draw`.
- **Pagination Focus & Scroll**: Blur focused elements inside `.dataTables_paginate` on `page.dt`/`draw.dt` (sync + `setTimeout(0)`), suppress `.dataTables_paginate` `:focus` outline/`box-shadow` in [`overlay.css`](chrome-extension/overlay.css), and scroll via `anchorEl.scrollIntoView({ block: 'start', inline: 'nearest', behavior: 'auto' })` with ancestor/window fallbacks.
- **Verify After Edits**: Run `node chrome-extension/tests/verify_v2.mjs` after any JavaScript change and add regression coverage for bug fixes.

### Pre-Commit Hook
A zero-dependency Git `pre-commit` hook is version-controlled in [`.githooks/pre-commit`](.githooks/pre-commit) and backed by [`scripts/pre-commit.mjs`](scripts/pre-commit.mjs). It validates staged index content across hygiene/conflict/secret checks, JSON & MV3 manifest asset integrity, `node --check` JS/MJS syntax, CSS balance/performance rules, extension invariants, and [`verify_v2.mjs`](chrome-extension/tests/verify_v2.mjs) (whenever `chrome-extension/**` is staged):

```bash
# One-time setup per clone (sets git config --local core.hooksPath .githooks)
node scripts/pre-commit.mjs --install

# Manual audit of all tracked files
node scripts/pre-commit.mjs --all

# Skip Stage 6 unit tests on a WIP commit (still runs static checks)
P3H_SKIP_TESTS=1 git commit -m "wip"
```
