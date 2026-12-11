// NetMonitor by Don PELY — floating network traffic widget.
// Frontend: renders the heartbeat graph, auto-scaling units, stats & settings.
// Rust backend supplies OS counters, live rates and persisted daily totals.

import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  LogicalSize,
  PhysicalPosition,
  currentMonitor,
  getCurrentWindow,
} from "@tauri-apps/api/window";
import {
  disable as autostartDisable,
  enable as autostartEnable,
  isEnabled as autostartIsEnabled,
} from "@tauri-apps/plugin-autostart";
import {
  fmtDateShort,
  fmtRate,
  fmtTotal,
  fmtTotalParts,
  peakLines,
  type UnitMode,
} from "./format";

const win = getCurrentWindow();

// ─────────────────────────── types ───────────────────────────
interface DayEntry {
  date: string;
  rx: number;
  tx: number;
  peak_rx: number;
  peak_tx: number;
  is_today: boolean;
}

interface PollResult {
  down_bps: number;
  up_bps: number;
  today_rx: number;
  today_tx: number;
  today_peak_rx: number;
  today_peak_tx: number;
  month_rx: number;
  month_tx: number;
  year_rx: number;
  year_tx: number;
  all_rx: number;
  all_tx: number;
  quota_used_rx: number;
  quota_used_tx: number;
  quota_total_bytes: number;
  quota_pct: number | null;
  cumulative_rx: number;
  cumulative_tx: number;
  interfaces: string[];
  history: DayEntry[];
  today: string;
}

interface Settings {
  unitMode: UnitMode;
  opacity: number; // 0.25..1
  intervalMs: number;
  interface: string; // "all" or interface name
  alwaysOnTop: boolean;
  clickThrough: boolean;
  autostart: boolean;
  expanded: boolean;
  tab: "stats" | "settings";
  quotaGb: number; // 0 = quota monitoring off
  quotaCycleDay: number; // 1..28
}

const COMPACT = { w: 292, h: 136 };
const EXPANDED = { w: 392, h: 600 };
const SETTINGS_KEY = "netmonitor.settings.v2";
const POS_KEY = "netmonitor.position.v1";
const MAX_SAMPLES = 110;

const defaults: Settings = {
  unitMode: "bytes",
  opacity: 0.82,
  intervalMs: 1000,
  interface: "all",
  alwaysOnTop: true,
  clickThrough: false,
  autostart: false,
  expanded: false,
  tab: "stats",
  quotaGb: 0,
  quotaCycleDay: 1,
};

let settings: Settings = { ...defaults };
try {
  const raw = localStorage.getItem(SETTINGS_KEY);
  if (raw) settings = { ...defaults, ...(JSON.parse(raw) as Partial<Settings>) };
} catch {
  /* keep defaults */
}
function saveSettings() {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    /* storage unavailable */
  }
}

// ─────────────────────────── DOM ───────────────────────────
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const pill = $("pill");
const compactEl = $("compact");
const expandedEl = $("expanded");
const graph = $("graph") as HTMLCanvasElement;
const ctx2d = graph.getContext("2d")!;
const downVal = $("downVal"), downUnit = $("downUnit");
const upVal = $("upVal"), upUnit = $("upUnit");
const todayTotals = $("todayTotals"), axisMax = $("axisMax"), ifaceName = $("ifaceName");
const btnLock = $("btnLock") as HTMLButtonElement;
const btnExpand = $("btnExpand") as HTMLButtonElement;
const btnCollapse = $("btnCollapse") as HTMLButtonElement;
const historyList = $("historyList");
const sessionInfo = $("sessionInfo");
const toastEl = $("toast");
const ctxMenu = $("ctxMenu");

// Formatting helpers live in ./format.ts (unit-tested in tests/format.test.ts).

// ─────────────────────────── toast / menus ───────────────────────────
let toastTimer: number | undefined;
function toast(msg: string, ms = 4200) {
  toastEl.textContent = msg;
  toastEl.hidden = false;
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => (toastEl.hidden = true), ms);
}

function hideCtxMenu() {
  ctxMenu.hidden = true;
}
document.addEventListener("pointerdown", (e) => {
  if (!ctxMenu.hidden && !(e.target as HTMLElement).closest("#ctxMenu")) hideCtxMenu();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    hideCtxMenu();
    document.querySelectorAll(".dd.open").forEach((el) => {
      el.classList.remove("open");
      (el.querySelector(".ddlist") as HTMLElement).hidden = true;
    });
  }
});
pill.addEventListener("contextmenu", (e) => {
  e.preventDefault();
  const x = Math.min(e.clientX, window.innerWidth - 196);
  const y = Math.min(e.clientY, window.innerHeight - 168);
  ctxMenu.style.left = `${Math.max(4, x)}px`;
  ctxMenu.style.top = `${Math.max(4, y)}px`;
  ctxMenu.hidden = false;
});

// ─────────────────────────── heartbeat graph ───────────────────────────
const samples: { d: number; u: number }[] = [];
let graphScale = 1024; // bytes/sec currently shown at half-height

function drawGraph() {
  const w = graph.clientWidth;
  const h = graph.clientHeight;
  if (w === 0 || h === 0) return;
  const dpr = window.devicePixelRatio || 1;
  const W = Math.round(w * dpr);
  const H = Math.round(h * dpr);
  if (graph.width !== W || graph.height !== H) {
    graph.width = W;
    graph.height = H;
  }
  const g = ctx2d;
  g.clearRect(0, 0, W, H);

  let peak = 1024;
  for (const s of samples) peak = Math.max(peak, s.d, s.u);
  // Grow instantly, decay gently so the heartbeat stays readable.
  graphScale = peak > graphScale ? peak : Math.max(peak, graphScale * 0.985);
  const maxLabel = fmtRate(graphScale, settings.unitMode);
  axisMax.textContent = `${maxLabel.value} ${maxLabel.unit}`;

  // faint horizontal gridlines (¼, ½, ¾ of scale)
  g.strokeStyle = "rgba(125,211,252,0.13)";
  g.lineWidth = Math.max(1, dpr * 0.6);
  g.setLineDash([3 * dpr, 5 * dpr]);
  for (const f of [0.25, 0.5, 0.75]) {
    const y = H - f * (H - 3 * dpr);
    g.beginPath();
    g.moveTo(0, y);
    g.lineTo(W, y);
    g.stroke();
  }
  g.setLineDash([]);

  // Blue-inspiration style: both series anchored to the bottom baseline.
  // Download = cyan filled waveform; upload = pink line/fill drawn on top.
  const drawSeries = (
    key: "d" | "u",
    stroke: string,
    fillTop: string,
    fillBottom: string,
    lineWidth: number,
  ) => {
    if (samples.length < 2) return;
    const step = W / (MAX_SAMPLES - 1);
    const x0 = W - (samples.length - 1) * step;
    const xEnd = x0 + (samples.length - 1) * step;
    const yOf = (v: number) => H - Math.min(1, v / graphScale) * (H - 3 * dpr);
    const grad = g.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, fillTop);
    grad.addColorStop(1, fillBottom);
    g.beginPath();
    samples.forEach((s, i) => {
      const x = x0 + i * step;
      const y = yOf(s[key]);
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    });
    g.strokeStyle = stroke;
    g.lineWidth = lineWidth * dpr;
    g.lineJoin = "round";
    g.lineCap = "round";
    g.stroke();
    g.lineTo(xEnd, H);
    g.lineTo(x0, H);
    g.closePath();
    g.fillStyle = grad;
    g.fill();
  };

  drawSeries("d", "#22d3ee", "rgba(34,211,238,0.45)", "rgba(34,211,238,0.04)", 1.9);
  drawSeries("u", "#fb7185", "rgba(251,113,133,0.30)", "rgba(251,113,133,0.03)", 1.6);
  // baseline
  g.strokeStyle = "rgba(125,211,252,0.35)";
  g.lineWidth = Math.max(1, dpr * 0.7);
  g.beginPath();
  g.moveTo(0, H - 0.5);
  g.lineTo(W, H - 0.5);
  g.stroke();
}

// ─────────────────────────── polling ───────────────────────────
let pollTimer: number | undefined;
let sessionStart: Date | null = null;

async function pollOnce() {
  let r: PollResult;
  try {
    r = await invoke<PollResult>("poll_stats", {
      filter: settings.interface === "all" ? null : settings.interface,
    });
  } catch {
    return; // backend momentarily unavailable; next tick retries
  }
  if (!sessionStart) sessionStart = new Date();

  samples.push({ d: r.down_bps, u: r.up_bps });
  if (samples.length > MAX_SAMPLES) samples.shift();
  drawGraph();

  const d = fmtRate(r.down_bps, settings.unitMode);
  const u = fmtRate(r.up_bps, settings.unitMode);
  downVal.textContent = d.value;
  downUnit.textContent = d.unit;
  upVal.textContent = u.value;
  upUnit.textContent = u.unit;

  todayTotals.textContent = `Today ↓ ${fmtTotal(r.today_rx)}  ↑ ${fmtTotal(r.today_tx)}`;

  // expanded stats
  $("todayDown").textContent = fmtTotal(r.today_rx);
  $("todayUp").textContent = fmtTotal(r.today_tx);
  $("todayTotal").textContent = fmtTotal(r.today_rx + r.today_tx);
  if (r.today_peak_rx + r.today_peak_tx > 0) {
    const [dl, ul] = peakLines(r.today_peak_rx, r.today_peak_tx, settings.unitMode);
    $("todayPeak").innerHTML =
      `<span class="peakline">${dl}</span><span class="peakline">${ul}</span>`;
  } else {
    $("todayPeak").textContent = "—";
  }
  const tot = fmtTotalParts(r.today_rx + r.today_tx);
  $("todayTotalVal").textContent = tot.value;
  $("todayTotalUnit").textContent = tot.unit;

  $("monthTotal").textContent = fmtTotal(r.month_rx + r.month_tx);
  $("monthDetail").textContent = `↓ ${fmtTotal(r.month_rx)}  ↑ ${fmtTotal(r.month_tx)}`;
  $("yearTotal").textContent = fmtTotal(r.year_rx + r.year_tx);
  $("yearDetail").textContent = `↓ ${fmtTotal(r.year_rx)}  ↑ ${fmtTotal(r.year_tx)}`;
  $("allTotal").textContent = fmtTotal(r.all_rx + r.all_tx);
  $("allDetail").textContent = `↓ ${fmtTotal(r.all_rx)}  ↑ ${fmtTotal(r.all_tx)}`;

  const quotaCard = $("quotaCard");
  const quotaPctEl = $("quotaPct");
  if (r.quota_total_bytes > 0 && r.quota_pct != null) {
    const pct = Math.max(0, r.quota_pct);
    const used = r.quota_used_rx + r.quota_used_tx;
    const remaining = Math.max(0, r.quota_total_bytes - used);
    quotaCard.hidden = false;
    $("quotaPctBig").textContent = `${Math.round(pct)}%`;
    ($("quotaBarFill") as HTMLElement).style.width = `${Math.min(100, pct).toFixed(1)}%`;
    $("quotaDetail").textContent =
      `Used ${fmtTotal(used)} of ${fmtTotal(r.quota_total_bytes)} · ${fmtTotal(remaining)} left this cycle`;
    quotaPctEl.textContent = `Quota ${Math.round(pct)}%`;
    quotaPctEl.classList.toggle("warn", pct >= 80);
  } else {
    quotaCard.hidden = true;
    quotaPctEl.textContent = "";
    quotaPctEl.classList.remove("warn");
  }

  const uptimeMin = Math.max(0, Math.floor((Date.now() - sessionStart.getTime()) / 60000));
  sessionInfo.textContent =
    `Session since ${sessionStart.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` +
    ` · up ${uptimeMin}m · since boot ↓ ${fmtTotal(r.cumulative_rx)} ↑ ${fmtTotal(r.cumulative_tx)}`;

  // interface list (preserve selection; fall back to "all" if it vanished)
  const have = new Set(r.interfaces);
  if (settings.interface !== "all" && !have.has(settings.interface)) {
    settings.interface = "all";
    saveSettings();
    samples.length = 0;
  }
  ifaceOptions = [
    { value: "all", label: "All interfaces" },
    ...r.interfaces.map((n) => ({ value: n, label: n })),
  ];
  ifaceDropdown.refreshLabel();
  ifaceName.textContent =
    settings.interface === "all" ? "All interfaces" : settings.interface;

  renderHistory(r.history, r.quota_total_bytes > 0 ? 5 : 8);
}

function renderHistory(history: DayEntry[], count: number) {
  const shown = history.slice(0, count); // recent days that fit without scrolling
  const maxTotal = Math.max(1, ...shown.map((h) => h.rx + h.tx));
  historyList.innerHTML = shown
    .map((h) => {
      const label = h.is_today ? "Today" : fmtDateShort(h.date);
      const dw = ((h.rx / maxTotal) * 100).toFixed(1);
      const uw = ((h.tx / maxTotal) * 100).toFixed(1);
      return `<div class="histrow">
        <span class="date ${h.is_today ? "today" : ""}">${label}</span>
        <span class="histbar"><span class="bd" style="width:${dw}%"></span><span class="bu" style="width:${uw}%"></span></span>
        <span class="vals">↓ ${fmtTotal(h.rx)}&nbsp; ↑ ${fmtTotal(h.tx)}</span>
      </div>`;
    })
    .join("");
}

function restartPolling() {
  window.clearInterval(pollTimer);
  pollTimer = window.setInterval(pollOnce, settings.intervalMs);
}

// ─────────────────────────── expand / collapse ───────────────────────────
async function clampIntoWorkArea(targetWLogical: number, targetHLogical: number) {
  try {
    const sf = await win.scaleFactor();
    const pos = await win.outerPosition();
    const monitor = await currentMonitor();
    if (!monitor) return;
    const wa = monitor.workArea;
    const w = targetWLogical * sf;
    const h = targetHLogical * sf;
    let x = pos.x;
    let y = pos.y;
    if (x + w > wa.position.x + wa.size.width) x = wa.position.x + wa.size.width - w - 8;
    if (y + h > wa.position.y + wa.size.height) y = wa.position.y + wa.size.height - h - 8;
    if (x < wa.position.x) x = wa.position.x + 8;
    if (y < wa.position.y) y = wa.position.y + 8;
    if (x !== pos.x || y !== pos.y) await win.setPosition(new PhysicalPosition(x, y));
  } catch {
    /* non-fatal */
  }
}

async function setExpanded(expanded: boolean, tab: "stats" | "settings" = settings.tab) {
  settings.expanded = expanded;
  settings.tab = tab;
  saveSettings();

  compactEl.hidden = expanded;
  expandedEl.hidden = !expanded;
  $("tabStats").classList.toggle("active", tab === "stats");
  $("tabSettings").classList.toggle("active", tab === "settings");
  $("paneStats").hidden = tab !== "stats";
  $("paneSettings").hidden = tab !== "settings";

  const size = expanded ? EXPANDED : COMPACT;
  if (expanded) await clampIntoWorkArea(size.w, size.h);
  try {
    await win.setSize(new LogicalSize(size.w, size.h));
  } catch {
    /* ignore */
  }
  drawGraph();
}

// ─────────────────────────── click-through ───────────────────────────
async function setClickThrough(on: boolean, opts: { warn?: boolean } = {}) {
  settings.clickThrough = on;
  saveSettings();
  btnLock.classList.toggle("on", on);
  ($("optClickThrough") as HTMLInputElement).checked = on;
  try {
    await invoke("set_click_through", { enabled: on });
  } catch {
    /* ignore */
  }
  if (on && opts.warn !== false) {
    toast(
      "Click-through lock ON — clicks now pass through the widget. Unlock via the tray icon menu or press Ctrl+Alt+M.",
      7000,
    );
  }
}

// ─────────────────────────── wiring ───────────────────────────
function makeDraggable(bar: HTMLElement) {
  bar.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest("button, input, select, .tab")) return;
    win.startDragging().catch(() => undefined);
  });
}
makeDraggable($("dragbar"));
makeDraggable($("dragbar2"));
$("dragbar").addEventListener("dblclick", () => void setExpanded(!settings.expanded));

btnExpand.addEventListener("click", () => void setExpanded(true, "stats"));
btnCollapse.addEventListener("click", () => void setExpanded(false));
btnLock.addEventListener("click", () => void setClickThrough(!settings.clickThrough));
$("tabStats").addEventListener("click", () => void setExpanded(true, "stats"));
$("tabSettings").addEventListener("click", () => void setExpanded(true, "settings"));

// ── custom dropdowns (native <select> popups render white/unreadable) ──
type DdOption = { value: string; label: string };

function buildDropdown(
  rootId: string,
  getOptions: () => DdOption[],
  getValue: () => string,
  onChange: (v: string) => void,
) {
  const root = $(rootId);
  const btn = root.querySelector(".ddbtn") as HTMLButtonElement;
  const label = root.querySelector(".ddlabel") as HTMLElement;
  const list = root.querySelector(".ddlist") as HTMLElement;
  const close = () => {
    list.hidden = true;
    root.classList.remove("open");
  };
  const closeAll = () =>
    document.querySelectorAll(".dd.open").forEach((el) => {
      el.classList.remove("open");
      (el.querySelector(".ddlist") as HTMLElement).hidden = true;
    });
  const refreshLabel = () => {
    const cur = getValue();
    label.textContent = getOptions().find((o) => o.value === cur)?.label ?? cur;
  };
  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    const wasHidden = list.hidden;
    closeAll();
    if (!wasHidden) return;
    const cur = getValue();
    list.innerHTML = "";
    for (const o of getOptions()) {
      const item = document.createElement("button");
      item.type = "button";
      item.textContent = o.label;
      if (o.value === cur) item.className = "selected";
      item.addEventListener("click", (ev) => {
        ev.stopPropagation();
        onChange(o.value);
        refreshLabel();
        close();
      });
      list.appendChild(item);
    }
    list.hidden = false;
    root.classList.add("open");
  });
  document.addEventListener("pointerdown", (e) => {
    if (!root.contains(e.target as Node)) close();
  });
  return { root, close, refreshLabel };
}

let ifaceOptions: DdOption[] = [{ value: "all", label: "All interfaces" }];
const ifaceDropdown = buildDropdown(
  "ifaceDropdown",
  () => ifaceOptions,
  () => settings.interface,
  (v) => {
    settings.interface = v;
    saveSettings();
    samples.length = 0;
    graphScale = 1024;
    ifaceName.textContent = v === "all" ? "All interfaces" : v;
    void pollOnce();
  },
);
const intervalDropdown = buildDropdown(
  "intervalDropdown",
  () => [
    { value: "500", label: "0.5 s" },
    { value: "1000", label: "1 s" },
    { value: "2000", label: "2 s" },
    { value: "5000", label: "5 s" },
  ],
  () => String(settings.intervalMs),
  (v) => {
    settings.intervalMs = Number(v);
    saveSettings();
    restartPolling();
  },
);
const quotaCycleDropdown = buildDropdown(
  "quotaCycleDropdown",
  () =>
    Array.from({ length: 28 }, (_, i) => i + 1).map((d) => ({
      value: String(d),
      label: `${d}${d === 1 ? "st" : d === 2 ? "nd" : d === 3 ? "rd" : "th"}`,
    })),
  () => String(settings.quotaCycleDay || 1),
  (v) => {
    settings.quotaCycleDay = Number(v) || 1;
    saveSettings();
    void pushQuota();
  },
);

($("unitBytes") as HTMLButtonElement).addEventListener("click", () => setUnitMode("bytes"));
($("unitBits") as HTMLButtonElement).addEventListener("click", () => setUnitMode("bits"));
function setUnitMode(mode: UnitMode) {
  settings.unitMode = mode;
  saveSettings();
  ($("unitBytes") as HTMLButtonElement).classList.toggle("active", mode === "bytes");
  ($("unitBytes") as HTMLButtonElement).setAttribute("aria-checked", String(mode === "bytes"));
  ($("unitBits") as HTMLButtonElement).classList.toggle("active", mode === "bits");
  ($("unitBits") as HTMLButtonElement).setAttribute("aria-checked", String(mode === "bits"));
  void pollOnce();
}

const opacityRange = $("opacityRange") as HTMLInputElement;
opacityRange.addEventListener("input", () => {
  settings.opacity = Number(opacityRange.value) / 100;
  saveSettings();
  applyOpacity();
});
function applyOpacity() {
  pill.style.setProperty("--op", String(settings.opacity));
  ($("opacityVal") as HTMLElement).textContent = `${Math.round(settings.opacity * 100)}%`;
}

const optOnTop = $("optOnTop") as HTMLInputElement;
optOnTop.addEventListener("change", () => {
  settings.alwaysOnTop = optOnTop.checked;
  saveSettings();
  void win.setAlwaysOnTop(settings.alwaysOnTop).catch(() => undefined);
});

const optAutostart = $("optAutostart") as HTMLInputElement;
optAutostart.addEventListener("change", async () => {
  try {
    if (optAutostart.checked) await autostartEnable();
    else await autostartDisable();
    settings.autostart = optAutostart.checked;
    saveSettings();
    toast(optAutostart.checked ? "NetMonitor will start with your system." : "Start-with-system disabled.");
  } catch {
    optAutostart.checked = !optAutostart.checked;
    toast("Could not change the start-with-system setting on this system.");
  }
});

const optClickThrough = $("optClickThrough") as HTMLInputElement;
optClickThrough.addEventListener("change", () => void setClickThrough(optClickThrough.checked));

// Quota lives in the Rust backend (it computes cycle usage), frontend only sets it.
async function pushQuota() {
  try {
    await invoke("set_quota", {
      gb: settings.quotaGb,
      cycleDay: settings.quotaCycleDay,
    });
  } catch {
    /* backend may still be starting */
  }
  void pollOnce();
}
const quotaGbInput = $("quotaGb") as HTMLInputElement;
quotaGbInput.addEventListener("change", () => {
  const v = Number(quotaGbInput.value);
  settings.quotaGb = isFinite(v) && v > 0 ? v : 0;
  quotaGbInput.value = settings.quotaGb ? String(settings.quotaGb) : "";
  saveSettings();
  void pushQuota();
});


$("btnResetToday").addEventListener("click", async () => {
  try {
    await invoke("reset_today");
    toast("Today’s counters reset.");
    void pollOnce();
  } catch {
    toast("Reset failed — is the backend running?");
  }
});
$("btnQuit").addEventListener("click", () => void invoke("request_quit"));

ctxMenu.addEventListener("click", async (e) => {
  const btn = (e.target as HTMLElement).closest<HTMLButtonElement>("button[data-act]");
  hideCtxMenu();
  if (!btn) return;
  switch (btn.dataset.act) {
    case "expand":
      void setExpanded(true, "stats");
      break;
    case "settings":
      void setExpanded(true, "settings");
      break;
    case "lock":
      void setClickThrough(!settings.clickThrough);
      break;
    case "hide":
      await win.hide().catch(() => undefined);
      break;
    case "quit":
      await invoke("request_quit").catch(() => undefined);
      break;
  }
});

window.addEventListener("resize", drawGraph);

// ─────────────────────────── tray events ───────────────────────────
void listen("netmonitor:expand", () => void setExpanded(true, "stats"));
void listen("netmonitor:settings", () => void setExpanded(true, "settings"));
void listen("netmonitor:stats-changed", () => void pollOnce());
void listen<boolean>("netmonitor:click-through", (e) => {
  const on = e.payload === true;
  settings.clickThrough = on;
  saveSettings();
  btnLock.classList.toggle("on", on);
  optClickThrough.checked = on;
  if (on) {
    toast(
      "Click-through lock ON — clicks pass through the widget. Unlock via the tray icon menu or press Ctrl+Alt+M.",
      7000,
    );
  }
});

// ─────────────────────────── init ───────────────────────────
async function init() {
  // reflected settings UI
  setUnitMode(settings.unitMode);
  opacityRange.value = String(Math.round(settings.opacity * 100));
  applyOpacity();
  intervalDropdown.refreshLabel();
  optOnTop.checked = settings.alwaysOnTop;
  quotaGbInput.value = settings.quotaGb ? String(settings.quotaGb) : "";
  quotaCycleDropdown.refreshLabel();
  ifaceDropdown.refreshLabel();
  void pushQuota();
  optClickThrough.checked = false; // never start click-through; enable manually
  settings.clickThrough = false;
  saveSettings();
  btnLock.classList.remove("on");

  // real autostart state from the OS
  try {
    settings.autostart = await autostartIsEnabled();
    optAutostart.checked = settings.autostart;
    saveSettings();
  } catch {
    optAutostart.checked = settings.autostart;
  }

  // restore saved position
  try {
    const raw = localStorage.getItem(POS_KEY);
    if (raw) {
      const { x, y } = JSON.parse(raw) as { x: number; y: number };
      await win.setPosition(new PhysicalPosition(x, y));
    }
  } catch {
    /* bottom-right default from Rust stands */
  }
  void win.onMoved(({ payload }) => {
    try {
      const p = payload as unknown as { x: number; y: number };
      localStorage.setItem(POS_KEY, JSON.stringify({ x: p.x, y: p.y }));
    } catch {
      /* ignore */
    }
  });

  // Visibility guard: never start off-screen (e.g. a monitor was unplugged,
  // or a saved position belongs to a display that no longer exists).
  try {
    const m = await currentMonitor();
    const pos = await win.outerPosition();
    const size = await win.outerSize();
    if (m) {
      const wa = m.workArea;
      const offscreen =
        pos.x < wa.position.x ||
        pos.y < wa.position.y ||
        pos.x + size.width > wa.position.x + wa.size.width ||
        pos.y + size.height > wa.position.y + wa.size.height;
      if (offscreen) {
        await win.setPosition(
          new PhysicalPosition(
            wa.position.x + wa.size.width - size.width - 16,
            wa.position.y + wa.size.height - size.height - 16,
          ),
        );
      }
    }
  } catch {
    /* non-fatal */
  }

  if (settings.alwaysOnTop !== true) {
    await win.setAlwaysOnTop(settings.alwaysOnTop).catch(() => undefined);
  }
  if (settings.expanded) await setExpanded(true, settings.tab);

  restartPolling();
  await pollOnce();
  drawGraph();
}

void init();
