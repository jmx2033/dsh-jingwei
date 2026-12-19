# Changelog

## Unreleased (S1 verified)

- Added an owner-scoped workbench with an action inbox, status and history filters, search before pagination, and merged planning requests.
- Added on-demand, plan-scoped event summaries with bounded scanning, cursors, retries, and stale-source response isolation. Global sequence numbers are labeled separately from owner todo counts.
- Added accessible SVG icons for the three workspace tabs and a minimal settings-lock endpoint instead of reading plan details from settings.
- Fixed cross-plan task events in plan-scoped queries, stale mutation locks after source switches, and the missing plan-detail focus target.
- Added real React DOM/jsdom lifecycle regressions, including post-unmount setter counts and guard-removal positive controls, with development-only dependencies. Real React/browser fixtures, Windows regressions, and the Linux verification workflow passed; installed-host integration remains unverified.
- Fixed native repository path identity checks, rejected rooted and drive-qualified command directories, and made shared path fixtures use native absolute paths.

## 0.1.0 — Release candidate

- Added six versioned workflow catalogs for software/IT, game development, video editing, teaching and learning, reverse engineering, and cybersecurity.
- Added schema v2 workflow selection, legacy profile migration, editable role profiles, and immutable plan workflow snapshots.
- Added owner-scoped planning, approval, manual gate decisions, recovery controls, and a standalone responsive client workspace.
- Added direct navigation from a plan's role-session list through the optional host workspace service; unavailable host capability and synchronous navigation failure remain visible and safe.
- Mobile progress and artifact descriptions span their card width for readable narrow-screen layouts.
- Added an append-only journal, replayable DAG state, one active Worker globally, persistent role sessions, and idempotent task dispatch.
- Added shell-free allowlisted command gates with repository-contained working directories, timeouts, and bounded output.
- Added deterministic workflow previews and a static package contents checker.
