# theme-design — the NetMonitor macOS design system

This folder is the **complete, self-contained design language** behind
NetMonitor's UI (light, frosted-glass, macOS Control Center inspired).
It exists so that any AI or human designer can be pointed at this folder
and asked to *"redesign this app to look exactly like this"* — and succeed
without guessing.

## How to use this folder

Read in this order:

1. **`DESIGN-SYSTEM.md`** — the full knowledge base: principles, tokens,
   layout modes, components, charts, iconography, motion, platform notes,
   accessibility floors, and copy rules.
2. **`tokens.css`** — copy-paste CSS custom properties + the core component
   classes (panel, cards, tiles, segmented control, switches, pills,
   dropdowns, traffic-light dots). Start from this file; override only
   the `--nm-*` variables.
3. **`screenshots/`** — pixel targets. Match these: compact widget,
   control-center panel, dashboard, settings pane. If your output doesn't
   look like these at a glance, you're not done.

Then apply the system to the target app:

- Keep the target app's **information architecture** (its features/data);
  replace only its **visual language** with this system.
- Preserve every existing functional control and ID/behavior contract
  where possible; restyle, don't remove.
- Verify visually (screenshot every mode) before declaring done.
  Corners, overflow, and bottom edges are where regressions hide.

## The one-sentence version

Light translucent frosted panels with generously rounded white cards,
colored icon tiles, iOS switches, segmented controls, tabular numerals,
and mirrored pink-up / blue-down bar charts — everything visible at once,
no scrollbars, nothing clipped, every corner rounded.

## Provenance

Distilled from NetMonitor v0.2.x (Tauri 2 desktop app, Windows/macOS/Linux).
Reference imagery that inspired it (macOS Control Center, Little Snitch
monitor windows) is **not** included here — only our own screenshots.
Author: Don PELY. License for this folder's contents: same as the repo
(GPL-3.0-or-later) — treat the CSS/tokens as reusable boilerplate.
