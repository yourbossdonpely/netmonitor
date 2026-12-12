# Design System — macOS frosted-glass (NetMonitor)

## 1. Principles

1. **Glass, not chrome.** Panels are translucent light material over the
   desktop; content sits on opaque-ish white cards. The window is
   frameless and transparent; the panel *is* the window shape.
2. **Everything visible at once.** No scrollbars in primary panels.
   Size the window/content to fit; paginate or summarize data instead
   of scrolling. (Long lists may scroll *invisibly* — styled out.)
3. **Corners are sacred.** Outer radius > card radius > control radius,
   concentric. Nothing ever touches or crosses a card/window edge:
   charts, pills, and text live inside padded card bounds. Bottom
   corners must be as finished as top corners.
4. **Color is meaning.** Blue (#0A84FF) = received/down/enabled-primary.
   Pink (#F04E8B) = sent/up. Green = toggles on. Red = danger/close.
   Grey = inactive. Icons are saturated; surfaces are not.
5. **Type is system type.** Native SF/system stack, semibold headings,
   tabular numerals for every number, sentence-case labels.
6. **Legibility floors.** Smallest text 10.5px; secondary text no lighter
   than `#55555C` on light cards. If it squints, it's wrong.

## 2. Tokens

### Color

| Token | Value | Use |
|---|---|---|
| `--nm-down` | `#0A84FF` | received/down accents, primary actions |
| `--nm-down-deep` | `#0066CC` | down text on light fills |
| `--nm-up` | `#F04E8B` | sent/up accents |
| `--nm-up-deep` | `#C2255C` | up text on light fills |
| `--nm-green` | `#34C759` | switch ON, success |
| `--nm-red` | `#FF3B30` / `#D70015` | danger text |
| `--nm-text` | `#1D1D1F` | primary text |
| `--nm-secondary` | `#55555C` | small/detail text (minimum contrast) |
| `--nm-muted` | `#6E6E73` | labels, hints |
| `--nm-faint` | `#7A7A80` | axis labels only (≥10.5px) |
| panel material | `rgb(242 242 245 / var(--op))` | window background, `--op` default 0.82 |
| card fill | `rgb(255 255 255 / 0.68)` | cards/tiles |
| hairlines | `rgb(0 0 0 / 0.05–0.1)` | borders/dividers |

Semantic gradients (icon tiles, chips, bars):
blue `#3DA9FF → #0A6CFF`, pink `#FF7EB0 → #F04E8B`,
violet `#BF8FFF → #8A5CF6`, grey `#E9E9EE → #D9D9E0`.

### Typography

Stack: `-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", system-ui, sans-serif`.
`font-variant-numeric: tabular-nums` on all figures.

| Role | Size / weight |
|---|---|
| Window title (brand) | 13px / 700 |
| Tile value | 16px / 700 |
| Rate value | 19px / 700 |
| Body / list rows | 12.5–13px / 400–600 |
| Labels | 11px / 400 (muted) |
| Micro (axis, pills) | 10.5px / 600–700 |
| Section headings (dashboard) | 10.5px / 700 uppercase, letter-spacing .07em, `#6E6E73` |

### Geometry

- Window panel: inset **4px** from window edge (absolute positioning —
  never `height:100vh` + margins, which pushes bottom corners out of
  the window and squares them off).
- Radii: window **24px** (dashboard 18px), cards/tiles **18px**,
  inline pills **14–15px**, peak/status pills **999px**, icon tiles
  **8–10px** (squircles), round buttons **50%**.
- Spacing: panel padding 11–14px; card padding 9–12px; gaps 8–10px;
  list-row padding 8px vertical.
- Shadows: panel `0 18px 44px rgb(0 0 0/.28)` + inset top highlight;
  cards `0 1px 3px rgb(0 0 0/.05)` + `inset 0 1px 0 rgb(255 255 255/.8)`.

## 3. Layout modes

Three nested modes, one window, resized per mode (always clamped to
the work area so nothing is ever off-screen):

```
COMPACT 320×252          PANEL 376×790               DASHBOARD 920×780
┌──────────────────┐     ┌──────────────────┐        ┌──────────────────────────────┐
│ [≡] NetMonitor   │     │ [≡] NetMonitor ⠿ ⌄│       │ ● ● ●  Dashboard      🔒 ⚙   │
│ All interfaces   │     │ ┌ Stats │ Settings ┐ │     ├─────────┬────────────┬───────┤
│ ┌ ↓ 2.4 KB/s ┐ ┌ ↑ 0 ┐│ │ ┌Σ tile┐ ┌Peak┐  │ │     │ 🔍 search│ ↑sent ↓recv│ Summ. │
│ │ graph bars │  │     │ │ graph card        │ │     │ iface…  │ live chart │ stats │
│ │ Σ 263MB today│     │ │ list card (rows)  │ │     │ iface…  │ history    │ top   │
│ └────────────┘  │     │ dropdown · history  │ │     │ ↑↓ pills│ chart+nav  │ quota │
└──────────────────┘     │ ⏺ ⏺ ⏻ ✕ toolbar   │ │     └─────────┴────────────┴───────┘
                         └──────────────────┘
```

- **Compact**: header (icon tile + name/interface + round lock/expand
  buttons) → two rate pills → graph card (tall enough to read) →
  footer (big Σ total today) → sub-footer (↓/↑ split · peak).
- **Panel** (Control Center): header → segmented tabs → 2 tiles →
  graph card with axis labels → list card → selector → history →
  circular icon toolbar (dashboard / lock / auto-start / quit).
- **Dashboard**: traffic-light header; left searchable icon list with
  mini-bars + sent/received pills + mini live graph; center live chart
  + history chart with paging; right Summary column mirroring the
  reference monitor window.

Window sizing rule: content must fit the chosen size *without*
scrolling. When data grows (history rows, quota card), trim rows or
swap tiles — never clip, never scroll. Cap sizes to the work area.

## 4. Components

- **Cards**: white 68% fill, 18px radius, hairline border, soft shadow,
  `overflow:hidden` so nothing escapes the rounded bounds.
- **Tiles**: icon tile (34px squircle, saturated gradient, white glyph)
  + label (11px muted) + value (16px/700). Two-up in a row.
- **Segmented control**: grey track `rgb(0 0 0/.08)`, 11px radius,
  active segment white with shadow. Used for tabs and unit switchers.
- **Switches**: 46×27 capsule, grey off / `#34C759` on, white knob
  with shadow, 19px travel.
- **Sliders**: native range with blue accent; full-width, value at right.
- **Pills**: sent = pink tint fill + deep-pink text; received = blue
  tint + deep-blue text; 999px radius; never wrap (shorten labels).
- **Peak pills**: tiny translucent pills pinned inside chart corners
  (up top-right, down bottom-right above axis labels).
- **List rows**: 26px colored icon chip + label + muted detail +
  bold right-aligned value; hairline dividers.
- **Dropdowns**: custom-built dark-on-light menus — **never native
  `<select>`** (OS popups render white and unreadable under dark text).
  Fixed-width list (238px), ellipsis long labels, selected = blue tint.
- **Round icon buttons**: 27–33px circles, white 72% fill; active
  state solid blue (lock) or green (auto-start).
- **Traffic lights** (dashboard/full windows): 12px red/yellow/green
  circles, each functional (close-to-widget / to-panel / always-on-top).

## 5. Charts — mirrored bars (signature element)

- Center hairline; **sent bars rise pink, received bars fall blue**.
- Light track columns `rgb(0 0 0/.05)` behind every bar; bar width
  ≈62% of column; fully rounded bar ends.
- Scale: grow instantly to peak, decay slowly (≈×0.985/poll) so spikes
  stay readable. Shared scale across up/down (same unit both sides).
- Peak labels are pills *inside* the card (top-right = up peak,
  bottom-right = down peak), values in the current unit system.
- History variant: same geometry per day, weekday labels beneath,
  sent/received total pills in the card header, pager in footer.
- Canvas must be sized by its card's content box (clientWidth/Height ×
  devicePixelRatio) and redrawn on resize/mode change. Bars never
  touch card edges — card padding ≥8px all around the plot.

## 6. Iconography

- App/feature icons: white glyphs on saturated gradient squircles
  (blue/pink/violet/grey), 8–10px radius, subtle colored shadow.
- Direction chips: filled circles with white ↓ (blue) / ↑ (pink).
- Chrome icons: 1.8–2.2px stroke, round caps/joins, currentColor.
- Toolbar rows: circular buttons, centered, 33px, icon-only with
  tooltips. Every icon button must *do* something.

## 7. Interaction & motion

- No decorative animation; motion only answers user action (mode
  resize, dropdown open). No fade/slide entrance choreography.
- Draggable by header (anywhere except on buttons/inputs).
- Expand chevron points **up** (room above), collapse points **down**.
- Double-click header toggles compact ↔ panel.
- Keyboard escape hatch for click-through: global hotkey + tray menu
  (never trap the user inside a click-through window).

## 8. Platform implementation notes (Tauri/desktop)

- Transparent frameless window: position the panel with
  `position:absolute; inset:4px` — **not** `height:100vh` + margins
  (that pushes bottom corners outside the window; they render square).
- Window `skipTaskbar` config alone may not hide the Windows taskbar
  button; set `WS_EX_TOOLWINDOW` and clear `WS_EX_APPWINDOW` directly
  (Win32 `Get/SetWindowLongPtr(GWL_EXSTYLE)` + `SWP_FRAMECHANGED`),
  plus the framework call. Verify with style inspection.
- `backdrop-filter` does not blur the desktop behind a transparent
  WebView2 window — fake glass with translucent fills + shadows.
- Native `<select>` popups and scrollbars are OS-themed and will clash;
  custom-build dropdowns, hide scrollbars on internal lists.
- DPI: do all layout math in logical units; convert via scaleFactor
  only for physical positioning/sizing to the work area.
- Screenshot verification: `PrintWindow` (PW_RENDERFULLCONTENT)
  captures WebView2 reliably; `CopyFromScreen` often misses
  hardware-accelerated transparent surfaces. Capture at physical size
  (logical × DPI factor) or corners/content will crop.

## 9. Copy rules

- Sentence case everywhere (except dashboard section headings).
- Name controls by what users understand ("Auto-start with system",
  "Check for updates now"), active voice, no filler.
- Empty states invite action ("No history yet", "No interfaces match").
- Errors state the problem + remedy in one line.
- Numbers always tabular; units auto-scale (B→KB→MB→GB, or bits mode).

## 10. Pre-flight checklist (every screen, every mode)

- [ ] All four outer corners fully rounded **and inside the window**
- [ ] No scrollbar visible anywhere; nothing clipped at any edge
- [ ] Charts/pills/text inside their cards with ≥8px breathing room
- [ ] Smallest text ≥10.5px; secondary text ≥ `#55555C`
- [ ] Every icon button works; every toggle survives a restart
- [ ] Long labels ellipsis-truncate instead of overflowing
- [ ] Window fits the smallest target work area (size capped)
- [ ] Screenshot inspected at 100% (not just code-reviewed)

## 11. Mode position memory

When a window has multiple sizes (compact → panel → dashboard), each
mode remembers its **own** position. Leaving a mode records its current
outer position; returning to a mode restores exactly that position
(then clamp to the work area). Expanding grows from the current
top-left; collapsing must land back where compact was left — never
where the larger mode happened to sit. Persist per-mode positions
(localStorage or app settings) and migrate any legacy single position
into the starting mode. Programmatic restores must not overwrite the
saved position of the mode being left (update the "current mode"
bookkeeping before moving).

## 12. Chart margins & bounds

Charts live inside cards with explicit gutters — bars never touch or
cross card edges:

- Plot area inset: ≥6px top/bottom, ≥5px right (in device px, scaled
  by DPR) inside the canvas; card padding ≥8px around the canvas.
- Track columns and bars are fully rounded (radius = half bar width).
- Peak labels are pills *inside* the card corners, above axis labels.
- Cards clip their contents (`overflow:hidden`) as a safety net, and
  long text ellipsis-truncates (`min-width:0` on flex children) —
  truncation is a backstop, not a layout strategy: size containers so
  truncation is rare.

## 13. Real-time sampling

Live graphs must *feel* live: default poll/render interval **250ms**
(100ms available for very smooth scrolling). The visible window is
`samples × interval` (110 × 250ms ≈ 27s). Scale auto-grows instantly
to a new peak and decays gently per tick (≈×0.985). Polling OS network
counters at 4Hz is cheap (one table snapshot per tick); persist
derived totals throttled (≥5s), never every tick.

## 14. Self-healing auto-start

Auto-start defaults **on** for first-run users (announced once with a
toast), and any explicit user toggle (Settings switch or tray menu,
kept in sync both ways) is recorded permanently. On every launch,
reconcile desired vs actual OS state: if the user chose ON but the OS
entry drifted away (registry cleaned, manual deletion), silently
re-enable it; if the user chose OFF, never touch it. Verify by
inspecting the actual OS registration (e.g. `HKCU\...\Run`), not just
the in-app toggle state.

Two failure modes existence-checks cannot see — handle both on every
launch when the user wants auto-start ON:

1. **Stale path.** The Run entry may point at a previous exe location
   (app moved, portable → installed, updater changed folders).
   `isEnabled` only checks the entry exists. Fix: unconditionally
   re-write the registration with the *current* executable path on
   each launch (idempotent), then verify.
2. **OS-level disable.** Windows keeps a separate approved/disabled
   record (`Explorer\StartupApproved\Run`, first byte `02`=disabled,
   `03`=enabled) driven from Task Manager's Startup apps. A disabled
   record blocks login launch no matter how valid the Run entry is.
   When the user has chosen ON in-app, clear that record (deleting
   the value = approved) so the in-app choice wins. The in-app toggle
   is the product's control surface; don't silently defer to an
   obscure OS-level flag the user forgot they set.

Symmetric drift also occurs (entry present but user chose OFF):
enforce an explicit disable in that case.

## 16. Stability hardening (startup & crash-proofing)

A floating always-on widget must never freeze on launch or die
quietly minutes later. Rules, each learned from a real failure:

- **Never block first paint on plugin IPC.** Init order: sync UI →
  show window at correct size → start polling → *then* resolve
  auto-start/updater. Every startup plugin call is raced against a
  timeout with a sane fallback (`withTimeout` pattern); one slow
  call must not stall the whole launch.
- **Isolate panics.** Release builds use `panic="unwind"` (never
  `abort`): a panic becomes a catchable event, not a vanishing
  process. Guard background threads with `catch_unwind` and always
  release the "pending" flags they own, so a dead thread can't gate
  the app forever. Shared-state locks recover from poisoning
  (`unwrap_or_else(|e| e.into_inner())`) — `expect()` on a lock turns
  one thread's panic into everyone's crash.
- **No backdrop-filter over animated canvases.** Translucent solid
  fills only; blur-over-live-pixels is a GPU-composition footgun on
  weaker iGPUs (perceived freeze).
- **Auto-update loop guard.** Startup update checks run at most once
  per day (persisted date); a failed install must never turn into a
  relaunch loop that looks like a crash.
- **Canvas height discipline.** Give every chart canvas an explicit
  CSS height inside `flex:none` cards (a flex-squeezed canvas once
  collapsed to 9px, yielding negative chart height → `roundRect`
  throw → blanked neighbouring charts). Guard tiny heights before
  drawing, and isolate each canvas draw in try/catch so one bad
  canvas can never blank the others.
- **Verify stability by watching, not assuming**: fresh-profile
  launches timed to first window, hostile registry states planted
  and repaired, multi-minute runs sampled for memory growth and
  responsiveness, OS fault logs checked for your binary.

## 15. Connection map (dashboard)

Full-mode dashboards may include a connection map card: a stylized dot
world map (procedural landmass ellipses, snapped dot grid) with the
local device as a rounded-square tile at centre and quadratic arcs to
remote endpoint nodes. Rules learned the hard way:

- **Endpoints are real, positions are schematic — say so.** Node IPs,
  ports, and service labels come from the OS connection table
  (established TCP). Node placement is a stable hash of the IP snapped
  to the nearest land dot. The card caption must state this; never
  fabricate geography (no fake GeoIP claims, no third-party lookups
  that leak the user's connections).
- **Zoom/pan is part of the component**: wheel zooms at the cursor
  (1×–4×, point-stationary), drag pans with clamping so the map always
  covers the viewport, and +/− round buttons sit inside the card's
  bottom-right corner like the reference.
- **Labels**: staggered above/below nodes by index parity, white halo
  (thick light stroke under dark text) for legibility over dots, and a
  collision skip (centres closer than ~58 CSS px suppress the later
  label — the node and arc still draw).
- **Canvas sizing discipline**: give every dashboard canvas an explicit
  CSS height and `flex:none` cards. A flex-squeezed canvas (verified:
  9px tall) makes chart height negative, throws in `roundRect`, and
  silently blanks everything drawn after it. Guard tiny heights and
  isolate each canvas draw in try/catch.
- Endpoint colour: blue = TCP, pink = UDP. Service names from a small
  static port table (443 HTTPS, 53 DNS, …), never from the network.
