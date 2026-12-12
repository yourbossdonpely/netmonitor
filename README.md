# NetMonitor

**NetMonitor by Don PELY** — a transparent, floating, always-on-top network
traffic monitor for **Windows, macOS and Linux**.

A small blue-glass widget you can drag anywhere on your desktop. It stays
above every other window, shows a live heartbeat graph of your traffic, and
never closes itself — close it and it simply hides to the system tray
(quit for real from the tray menu or the widget itself).

![NetMonitor logo](assets/logo.png)

![NetMonitor floating widget](assets/screenshot-widget.png)

## Development process — mandatory 100x workflow

**Every change to this codebase — features, fixes, refactors, UI —
must go through the 100x Engineer system vendored in this repo.
Nothing is built outside that process.**

- **Method:** `.agents/skills/100x/SKILL.md` (pipeline: brief → core →
  build → depth → polish → must-not-break → review → ship), with
  `100x-solo` for single-model runs and `100x-judge` for review rounds.
  Full upstream tooling lives in `tools/100x-engineer/`; the CLI is
  installed on the dev machine (`100x doctor`).
- **Design law:** `theme-design/` — read it before touching UI, verify
  by screenshot against `theme-design/screenshots/` after.
- **Non-negotiables:** challenges in writing before verification
  (suspicions first, findings before fixes), test-first for logic
  (`npm test`, `cargo test` — whole suites green), screenshot-proven
  UI, claims labeled measured / inferred / guess.
- **Entry point:** `AGENTS.md` at the repo root — every coding agent
  here reads it first.

If a change hasn't gone through this process, it doesn't land.

## Features

- **Real-time upload & download monitoring** — live rates with a moving
  waveform graph (cyan = download ▽, pink = upload △).
- **Auto-scaling units** — speeds climb and fall through the units on their
  own: `KB/s → MB/s → GB/s → TB/s`. Switch in Settings to **kilobits**
  (`Kb/s → Mb/s → Gb/s`, the way ISPs advertise) if you prefer.
- **Historical traffic charts & statistics** — daily history chart in the
  expanded panel; **today / this month / this year / all tracked** totals,
  plus daily peak speeds.
- **Reopens with the real today total** — on Windows, NetMonitor seeds
  today's counters from Windows' own per-day network usage logs
  (`ConnectionProfile.GetNetworkUsageAsync`, summed over all profiles), so
  relaunching mid-day or first installing mid-day shows the day's actual
  usage — not just since-launch. On other systems it bootstraps from
  since-boot counters when the machine booted today.
- **Total data transferred** — every byte is counted once, persisted across
  restarts (no double-counting, no lost days).
- **Network adapter selection** — monitor all interfaces or one specific
  adapter (Wi-Fi, Ethernet, VPN…).
- **Configurable floating window** — drag anywhere, adjust transparency,
  always-on-top toggle, refresh interval, and an optional click-through lock.
- **System tray integration** — tray icon with Show/Hide, Statistics,
  Settings, Start-with-system, Reset counters and Quit. Left-click toggles
  the widget.
- **Internet data quota monitoring** — enter your plan size (e.g. 500 GB)
  and billing-cycle start day; NetMonitor shows % used and remaining quota
  in the widget and in Statistics.
- **Auto-starts with your system** — on by default at first launch (with a
  one-time toast); turn it off anytime in Settings or the tray menu, and
  your choice is respected forever. Plus a single-instance guarantee:
  launching twice just shows the existing widget.
- **Auto-update** — checks GitHub Releases shortly after launch (and on
  demand in Settings), downloads the signed update, installs it and
  restarts itself.
- **Three views, macOS-inspired** — compact widget, a frosted-glass
  control-center panel, and a full dashboard (live mirrored chart, 14-day
  history chart with paging, searchable per-interface list and summary).
  Pink = sent (↑), blue = received (↓) throughout.

## How traffic is measured (native APIs, Rust backend)

All measurement happens in the **Rust backend** — the web frontend only
displays numbers. Every poll reads the operating system's cumulative
per-interface byte counters and diffs them against the previous read:

- **Windows:** the native **IP Helper API** — `GetIfTable2` (table snapshot;
  `GetIfEntry2` per interface) via the `windows` crate. `InOctets` /
  `OutOctets` counters, loopback adapters excluded by interface type.
- **macOS / Linux:** the native OS counters via the `sysinfo` crate
  (`getifaddrs` on macOS, `/proc/net/dev` on Linux), loopback excluded.

Rates = counter difference ÷ elapsed time between polls. Daily/monthly/
yearly totals and peaks are accumulated in Rust and persisted to
`netmonitor-state.json` in the app-data folder (about 13 months retained).
Counter resets (adapter reset, reboot) are detected and never produce
negative or phantom traffic. **All interfaces** sums your physical
Ethernet/Wi-Fi adapters only — driver-stack clone rows (Npcap/WFP/QoS filter
layers), tunnels and miniports that `GetIfTable2` also returns are excluded
from the total so traffic is never double-counted; any single adapter
(including VPN/tunnel adapters) can still be selected individually.

## Technology choice

| Candidate | Why / why not |
|---|---|
| **Tauri 2 (Rust + webview)** ✅ chosen | ~10 MB app that can run all day; frameless transparent always-on-top window on all three OSes (`macOSPrivateApi` on macOS); tray + autostart plugins; one codebase. |
| Electron | Works, but ~150 MB resident for a tiny meter — wrong trade-off for an always-on background widget. |
| Flutter / Python | Weak or native-only always-on-top transparent widget story; packaging pain. |
| Separate native apps (Swift / C# / GTK) | Best possible feel, but three apps to build and maintain. |

Linux note: always-on-top/click-through depend on your compositor — full
support on X11; Wayland compositors restrict these by design.

## Build from source

Prerequisites: [Node.js](https://nodejs.org) 18+, [Rust](https://rustup.rs),
and Tauri's platform prerequisites (WebView2 on Windows — preinstalled on
Windows 10/11; GTK/WebKitGTK on Linux; Xcode CLT on macOS).

```bash
npm install
npm run tauri dev      # run in development
npm run tauri build    # produce installers in src-tauri/target/release
npm test               # frontend unit tests (formatting, auto-start, dashboard logic)
cargo test --manifest-path src-tauri/Cargo.toml   # Rust unit tests (quota, clone filters)
```

Release signing (for the auto-updater): generate a signing keypair once with
`npm run tauri -- signer generate -w <path-to-private-key>`, commit the
**public** key into `tauri.conf.json` (`plugins.updater.pubkey`), and store
the private key in the `TAURI_SIGNING_PRIVATE_KEY` GitHub secret used by CI.
**Back up the private key** — without it, updates for installs carrying that
public key can no longer be signed. Never commit the private key.

## Project structure

```
index.html                  widget + expanded panel markup
src/main.ts                 polling, heartbeat graph, settings UI
src/styles.css              deep-blue glass theme
src-tauri/src/lib.rs        counters (GetIfTable2 / sysinfo), daily totals,
                            quota math, tray, autostart, persistence
assets/logo.png             app logo / icon source (brass gauge with live graph)
```

## Roadmap

- Monthly/yearly bar charts and CSV export of history
- Quota alerts at 80 % / 95 % / 100 %
- Per-interface history views
- Light theme variant (still blue-first)

## License

**NetMonitor by Don PELY** — Copyright © 2026 Don PELY.

Licensed under the GNU General Public License v3.0 — see [LICENSE](LICENSE)
(full text) and [COPYRIGHT](COPYRIGHT) (copyright notice).
