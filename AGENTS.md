# NetMonitor by Don PELY — agent instructions

Read this file first, every session. It points at the two knowledge
bases that govern all work in this repo. Do not improvise around them.

## 1. Design system — `theme-design/`

The UI has one design language: light frosted-glass macOS Control
Center style. Before touching any UI code, read:

- `theme-design/README.md` — how to use the folder
- `theme-design/DESIGN-SYSTEM.md` — tokens, layout modes, components,
  charts, platform pitfalls, pre-flight checklist
- `theme-design/tokens.css` — copy-paste tokens + core components
- `theme-design/screenshots/` — the visual targets (compact, panel,
  dashboard, settings)

The full 100x Engineer tooling also lives in this repo at
`tools/100x-engineer/` (vendored upstream checkout, MIT). The CLI is
installed globally on this machine (`100x doctor`: 25 ok, 1 warn —
no judge chosen, by design for solo runs).

Rules that bite hardest: panel positioned with `inset:4px` (never
`100vh` + margins — square bottom corners); no visible scrollbars;
charts get plot gutters and never touch card edges; custom dropdowns
only (never native `<select>`); smallest text 10.5px at ≥ `#55555C`;
every mode remembers its own window position; verify visually with
screenshots before claiming done (PrintWindow captures WebView2
reliably; `CopyFromScreen` often misses it).

## 2. Engineering method — `.agents/skills/100x/`

This repo vendors the **100x Engineer** skill set
(DeadInternetStudios/100x-engineer-skill, MIT — see
`.agents/skills/100x/UPSTREAM-LICENSE`):

- `.agents/skills/100x/SKILL.md` — main pipeline: brief → core →
  build → depth → polish passes (visual, judged) → must-not-break
  checks → review rounds → ship. Read the stage reference only when
  entering that stage.
- `.agents/skills/100x-solo/SKILL.md` — the whole run in one chat
  with written self-challenges (the practical mode here).
- `.agents/skills/100x-judge/SKILL.md` — judge rounds.

**MANDATORY: nothing is built outside the 100x system.** Every
feature, fix, refactor, and UI change in this repo goes through the
vendored 100x skill flow above (solo mode when one model works alone).
Code written without that process — no challenge suspicions, no
test-first, no screenshot verification — does not land. When in
doubt, stop and run the process, don't improvise around it.

Non-negotiables distilled from the skill, applied to every change:

- **Test-first for logic.** Write the failing test, watch it fail,
  implement, watch it pass. Suites: `npm test` (JS unit tests in
  `tests/`), `cargo test --manifest-path src-tauri/Cargo.toml`.
  Run the *whole* suite before claiming done; report failures by name.
- **Verify by rendering.** Screenshot every affected mode, compare
  against `theme-design/screenshots/`, fix visible differences, repeat.
  Never claim a visual match from code inspection alone.
- **Claims are labeled** measured / inferred / guess. A short message
  never hides a failure.
- **Decide, log, move on.** Cheap reversible choices don't need the
  owner; record them in commit messages.
- The `100x` CLI tool itself is **not** installed by agents (per the
  skill's trust rules the owner installs it via the upstream
  `scripts/install.sh`); the vendored skill files are the method.

## 3. Project facts

- Tauri 2 (Rust backend + vanilla-TS frontend). Windows native
  counters via `GetIfTable2`; macOS/Linux via `sysinfo`.
- Today totals are seeded at startup from Windows' per-day usage
  logs (`ConnectionProfile.GetNetworkUsageAsync`) with boot-anchored
  and same-day fallbacks — see `run_seed` in `src-tauri/src/lib.rs`.
- Auto-start defaults ON, self-heals stale registrations and clears
  the `StartupApproved` disabled marker; explicit user OFF is forever.
- Auto-update: signed GitHub Releases (`plugins.updater` in
  `tauri.conf.json`); private key lives ONLY in the
  `TAURI_SIGNING_PRIVATE_KEY` GitHub secret (backed up outside the
  repo by the owner). Never commit key material.
- Releases: bump version in `package.json`, `src-tauri/Cargo.toml`,
  `src-tauri/tauri.conf.json` → commit → annotated tag `vX.Y.Z` →
  `.github/workflows/release.yml` builds Win/macOS(universal)/Linux
  → publish the draft release.
