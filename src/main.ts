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
  fmtRate,
  fmtTotal,
  fmtTotalParts,
  peakLines,
  splitLine,
  peakMiniLine,
  type UnitMode,
} from "./format";
import { resolveAutostart, withTimeout } from "./autostart";
import {
  windowHistory,
  topInterfaces,
  clampMapView,
  zoomMapAt,
  worldToScreen,
  type MapView,
} from "./dashboard";
import { check } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import pkg from "../package.json";

const APP_VERSION = (pkg as { version: string }).version;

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
  windows_seed_applied: boolean;
  cumulative_rx: number;
  cumulative_tx: number;
  interfaces: string[];
  interface_stats: { name: string; rx: number; tx: number }[];
  history: DayEntry[];
  today: string;
}

type Mode = "compact" | "panel" | "dashboard";

interface Settings {
  unitMode: UnitMode;
  opacity: number; // 0.25..1
  intervalMs: number;
  interface: string; // "all" or interface name
  alwaysOnTop: boolean;
  clickThrough: boolean;
  autostart: boolean;
  autostartChosen?: boolean;
  autoUpdate: boolean;
  lastAutoCheckDate?: string;
  mode: Mode;
  tab: "stats" | "settings";
  quotaGb: number; // 0 = quota monitoring off
  quotaCycleDay: number; // 1..28
}

const COMPACT = { w: 320, h: 252 };
const PANEL = { w: 376, h: 790 };
const DASHBOARD = { w: 920, h: 780 };
const SETTINGS_KEY = "netmonitor.settings.v2";
const POS_KEY = "netmonitor.position.v1";
const POSITIONS_KEY = "netmonitor.positions.v1";
const MAX_SAMPLES = 110;

const defaults: Settings = {
  unitMode: "bytes",
  opacity: 0.82,
  intervalMs: 250,
  interface: "all",
  alwaysOnTop: true,
  clickThrough: false,
  autostart: false,
  autoUpdate: true,
  mode: "compact",
  tab: "stats",
  quotaGb: 0,
  quotaCycleDay: 1,
};

let settings: Settings = { ...defaults };
try {
  const raw = localStorage.getItem(SETTINGS_KEY);
  if (raw) {
    const parsed = JSON.parse(raw) as Partial<Settings>;
    settings = { ...defaults, ...parsed };
    // v0.2.3: real-time charts — migrate the old 1s default to 250ms.
    if (parsed.intervalMs === 1000) settings.intervalMs = 250;
  }
} catch {
  /* keep defaults */
}
// Migrate pre-mode saves (expanded:boolean) to the new mode field.
if (!(settings as { mode?: Mode }).mode) {
  settings.mode = (settings as unknown as { expanded?: boolean }).expanded
    ? "panel"
    : "compact";
}

// Per-mode remembered window positions (compact/panel/dashboard each
// return to exactly where they were left).
let currentMode: Mode = settings.mode;
let modePositions: Partial<Record<Mode, { x: number; y: number }>> = {};
function saveModePositions() {
  try {
    localStorage.setItem(POSITIONS_KEY, JSON.stringify(modePositions));
  } catch {
    /* ignore */
  }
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
const dashboardEl = $("dashboard");
const graph = $("graph") as HTMLCanvasElement;
const panelGraphEl = $("panelGraph") as HTMLCanvasElement;
const dashGraphEl = $("dashGraph") as HTMLCanvasElement;
const sideGraphEl = $("sideGraph") as HTMLCanvasElement;
const historyChartEl = $("historyChart") as HTMLCanvasElement;
const downVal = $("downVal"), downUnit = $("downUnit");
const upVal = $("upVal"), upUnit = $("upUnit");
const ifaceName = $("ifaceName");
const btnLock = $("btnLock") as HTMLButtonElement;
const btnExpand = $("btnExpand") as HTMLButtonElement;
const btnCollapse = $("btnCollapse") as HTMLButtonElement;
const sessionInfo = $("sessionInfo");
const toastEl = $("toast");
const ctxMenu = $("ctxMenu");
// dashboard refs
const ifaceListEl = $("ifaceList");
const ifaceSearchEl = $("ifaceSearch") as HTMLInputElement;
let lastHistory: DayEntry[] = [];
let lastIfaceStats: { name: string; rx: number; tx: number }[] = [];
let histOffset = 0;
let ifaceListSig = "";
let graphAppsSig = "";
let lastQuotaPct: number | null = null;
let updateAvailableVersion: string | null = null;
interface ConnEndpoint { ip: string; port: number; protocol: string; count: number }
let lastConnections: ConnEndpoint[] = [];
let lastConnAt = 0;
let mapView: MapView = { scale: 1, tx: 0, ty: 0 };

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

// ─────────────────────────── mirrored bar graph ───────────────────────────
// macOS reference style: sent (upload) = pink bars UP, received (download)
// = blue bars DOWN, on light track columns, newest at the right edge.
const samples: { d: number; u: number }[] = [];
let graphScale = 1024; // bytes/sec currently shown at half-height
const hoverScrub = new Map<HTMLCanvasElement, number>();

const UP_COLOR = "#f04e8b";
const DOWN_COLOR = "#0a84ff";

function rr(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  g.roundRect(x, y, w, h, Math.min(r, w / 2, h / 2));
}

function drawMirroredBars(canvas: HTMLCanvasElement, buckets = MAX_SAMPLES) {
  const cw = canvas.clientWidth;
  const ch = canvas.clientHeight;
  if (cw === 0 || ch === 0) return;
  const dpr = window.devicePixelRatio || 1;
  const W = Math.round(cw * dpr);
  const H = Math.round(ch * dpr);
  if (canvas.width !== W || canvas.height !== H) {
    canvas.width = W;
    canvas.height = H;
  }
  const g = canvas.getContext("2d")!;
  g.clearRect(0, 0, W, H);
  if (H < 12 * dpr) return;

  const mid = H / 2;
  const half = H / 2 - 6 * dpr;
  const n = samples.length;
  const bc = Math.max(1, Math.min(buckets, Math.max(1, n)));
  const colW = (W - 5 * dpr) / bc;
  const barW = Math.max(2 * dpr, colW * 0.62);
  const xFor = (b: number) => W - 5 * dpr - (bc - b) * colW + (colW - barW) / 2;

  // aggregate samples into buckets (averages) — fewer, bigger bars
  const upVals: number[] = [];
  const downVals: number[] = [];
  for (let b = 0; b < bc; b++) {
    const s0 = Math.floor((b * n) / bc);
    const s1 = Math.max(s0 + 1, Math.floor(((b + 1) * n) / bc));
    let u = 0;
    let d = 0;
    let c = 0;
    for (let i = s0; i < s1 && i < n; i++) {
      u += samples[i].u;
      d += samples[i].d;
      c++;
    }
    upVals.push(c ? u / c : 0);
    downVals.push(c ? d / c : 0);
  }

  // track columns
  g.fillStyle = "rgba(0,0,0,0.055)";
  for (let b = 0; b < bc; b++) {
    rr(g, xFor(b), 2.5 * dpr, barW, H - 5 * dpr, barW / 2);
    g.fill();
  }
  // bars (oldest bucket at left; right-aligned while filling)
  for (let b = 0; b < bc; b++) {
    const x = xFor(b);
    const uh = Math.min(1, upVals[b] / graphScale) * half;
    if (uh > 0.5 * dpr) {
      const grad = g.createLinearGradient(0, mid - uh, 0, mid);
      grad.addColorStop(0, "#ff7eb0");
      grad.addColorStop(1, UP_COLOR);
      g.fillStyle = grad;
      rr(g, x, mid - uh, barW, uh, barW / 2);
      g.fill();
    }
    const dh = Math.min(1, downVals[b] / graphScale) * half;
    if (dh > 0.5 * dpr) {
      const grad = g.createLinearGradient(0, mid, 0, mid + dh);
      grad.addColorStop(0, DOWN_COLOR);
      grad.addColorStop(1, "#3da9ff");
      g.fillStyle = grad;
      rr(g, x, mid, barW, dh, barW / 2);
      g.fill();
    }
  }
  // hover scrubber outline (reference selection column)
  const hb = hoverScrub.get(canvas);
  if (hb != null && hb < bc) {
    g.strokeStyle = "rgba(10,132,255,0.85)";
    g.lineWidth = 1.6 * dpr;
    rr(g, xFor(hb), 2 * dpr, barW, H - 4 * dpr, barW / 2);
    g.stroke();
  }
  // centre line
  g.fillStyle = "rgba(0,0,0,0.14)";
  g.fillRect(0, mid - 0.5 * dpr, W, Math.max(1, dpr));
}

function drawGraphs() {
  let peak = 1024;
  let maxU = 0;
  let maxD = 0;
  for (const s of samples) {
    peak = Math.max(peak, s.d, s.u);
    maxU = Math.max(maxU, s.u);
    maxD = Math.max(maxD, s.d);
  }
  // Grow instantly, decay gently so the graph stays readable.
  graphScale = peak > graphScale ? peak : Math.max(peak, graphScale * 0.985);

  drawMirroredBars(graph, 56);
  drawMirroredBars(panelGraphEl, 24);
  drawMirroredBars(dashGraphEl, 40);
  drawMirroredBars(sideGraphEl, 36);
  try {
    drawHistoryChart();
  } catch {
    /* one canvas must never blank the others */
  }
  try {
    drawMap();
  } catch {
    /* ignore */
  }

  const uf = fmtRate(maxU, settings.unitMode);
  const df = fmtRate(maxD, settings.unitMode);
  for (const id of ["upPeak", "panelUpPeak", "dashUpPeak"]) {
    $(id).textContent = `↑ ${uf.value} ${uf.unit}`;
  }
  for (const id of ["downPeak", "panelDownPeak", "dashDownPeak"]) {
    $(id).textContent = `↓ ${df.value} ${df.unit}`;
  }
}

function drawHistoryChart() {
  const canvas = historyChartEl;
  if (!canvas.clientWidth) return;
  const w = windowHistory(lastHistory, histOffset, 14);
  $("histSentTotal").textContent = fmtTotal(w.upTotal);
  $("histRecvTotal").textContent = fmtTotal(w.downTotal);
  $("histRangeLabel").textContent = histOffset === 0 ? "Last 14 days" : "Earlier days";
  ($("histPrev") as HTMLButtonElement).disabled = !w.hasOlder;
  ($("histNext") as HTMLButtonElement).disabled = !w.hasNewer;

  const dpr = window.devicePixelRatio || 1;
  const W = Math.round(canvas.clientWidth * dpr);
  const H = Math.round(canvas.clientHeight * dpr);
  if (canvas.width !== W || canvas.height !== H) {
    canvas.width = W;
    canvas.height = H;
  }
  const g = canvas.getContext("2d")!;
  g.clearRect(0, 0, W, H);
  const days = [...w.days].reverse(); // oldest left → newest right
  if (days.length === 0) {
    g.fillStyle = "rgba(0,0,0,0.35)";
    g.font = `${12 * dpr}px system-ui`;
    g.textAlign = "center";
    g.fillText("No history yet", W / 2, H / 2);
    return;
  }
  const labelH = 17 * dpr;
  const chartH = H - labelH;
  if (chartH < 20 * dpr) return;
  const mid = chartH * 0.46;
  const halfUp = mid - 6 * dpr;
  const halfDown = chartH - mid - 6 * dpr;
  let maxV = 1;
  for (const d of days) maxV = Math.max(maxV, d.rx, d.tx);
  const slots = 14;
  const slotW = W / slots;
  const barW = Math.max(2 * dpr, slotW * 0.58);
  // track columns
  g.fillStyle = "rgba(0,0,0,0.05)";
  for (let i = 0; i < slots; i++) {
    rr(g, i * slotW + (slotW - barW) / 2, 2 * dpr, barW, chartH - 4 * dpr, barW / 2);
    g.fill();
  }
  const firstSlot = slots - days.length;
  days.forEach((d, i) => {
    const x = (firstSlot + i) * slotW + (slotW - barW) / 2;
    const uh = Math.min(1, d.tx / maxV) * halfUp;
    if (uh > 0.5 * dpr) {
      g.fillStyle = UP_COLOR;
      rr(g, x, mid - uh, barW, uh, barW / 2);
      g.fill();
    }
    const dh = Math.min(1, d.rx / maxV) * halfDown;
    if (dh > 0.5 * dpr) {
      g.fillStyle = DOWN_COLOR;
      rr(g, x, mid, barW, dh, barW / 2);
      g.fill();
    }
    if (slotW > 26 * dpr) {
      const [y, m, dd] = d.date.split("-").map(Number);
      const wd = new Date(y, m - 1, dd).toLocaleDateString(undefined, { weekday: "short" });
      g.fillStyle = d.is_today ? "rgba(0,0,0,0.75)" : "rgba(0,0,0,0.4)";
      g.font = `${d.is_today ? 700 : 400} ${9.5 * dpr}px system-ui`;
      g.textAlign = "center";
      g.fillText(wd, (firstSlot + i) * slotW + slotW / 2, H - 4 * dpr);
    }
  });
  g.fillStyle = "rgba(0,0,0,0.14)";
  g.fillRect(0, mid - 0.5 * dpr, W, Math.max(1, dpr));
}

// ─────────────────────────── connection map ───────────────────────────
// Stylized dot world-map (procedural landmass ellipses). Endpoint IPs are
// REAL (OS connection table); their positions are schematic (snapped to
// the nearest land dot from a stable hash of the IP) — the caption says so.
const LAND: [number, number, number, number][] = [
  [0.17, 0.30, 0.125, 0.15], [0.21, 0.43, 0.095, 0.10], [0.12, 0.20, 0.075, 0.07], // North America
  [0.265, 0.60, 0.05, 0.13], [0.29, 0.75, 0.032, 0.10], // South America
  [0.50, 0.30, 0.04, 0.085], [0.535, 0.215, 0.055, 0.045], // Europe
  [0.53, 0.55, 0.058, 0.165], [0.565, 0.40, 0.05, 0.07], // Africa
  [0.70, 0.30, 0.17, 0.12], [0.75, 0.47, 0.09, 0.09], [0.815, 0.40, 0.065, 0.07], // Asia
  [0.635, 0.48, 0.033, 0.085], // India
  [0.79, 0.63, 0.075, 0.028], // SE Asia islands
  [0.835, 0.79, 0.052, 0.065], // Australia
  [0.865, 0.37, 0.014, 0.045], // Japan
  [0.495, 0.255, 0.012, 0.03], // UK
  [0.53, 0.155, 0.03, 0.06], // Scandinavia
  [0.885, 0.24, 0.06, 0.07], // far-east Russia
  [0.33, 0.135, 0.045, 0.05], // Greenland
  [0.07, 0.22, 0.05, 0.06], // Alaska
  [0.92, 0.85, 0.018, 0.038], // New Zealand
];
let landDots: { x: number; y: number }[] | null = null;
function getLandDots() {
  if (landDots) return landDots;
  const dots: { x: number; y: number }[] = [];
  for (let y = 0.009; y < 1; y += 0.018) {
    for (let x = 0.0045; x < 1; x += 0.009) {
      const onLand = LAND.some(([cx, cy, rx, ry]) => {
        const dx = (x - cx) / rx;
        const dy = (y - cy) / ry;
        return dx * dx + dy * dy <= 1;
      });
      if (onLand) dots.push({ x, y });
    }
  }
  landDots = dots;
  return dots;
}
function hashIp(ip: string): number {
  let h = 2166136261;
  for (let i = 0; i < ip.length; i++) {
    h ^= ip.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}
const SERVICE_NAMES: Record<number, string> = {
  443: "HTTPS", 80: "HTTP", 853: "DoT", 53: "DNS", 22: "SSH", 25: "SMTP",
  587: "SMTP", 993: "IMAPS", 995: "POP3S", 8443: "HTTPS", 5222: "XMPP",
  8080: "HTTP", 6881: "BitTorrent", 123: "NTP", 5060: "SIP",
};

function drawMap() {
  const canvas = $("mapCanvas") as HTMLCanvasElement;
  if (!canvas.clientWidth || !canvas.clientHeight) return;
  const dpr = window.devicePixelRatio || 1;
  const W = Math.round(canvas.clientWidth * dpr);
  const H = Math.round(canvas.clientHeight * dpr);
  if (canvas.width !== W || canvas.height !== H) {
    canvas.width = W;
    canvas.height = H;
  }
  mapView = clampMapView(mapView, W, H);
  const g = canvas.getContext("2d")!;
  g.clearRect(0, 0, W, H);
  const dots = getLandDots();
  const S = (x: number, y: number) => worldToScreen(mapView, x, y, W, H);
  g.fillStyle = "rgba(60,60,70,0.30)";
  for (const d of dots) {
    const p = S(d.x, d.y);
    if (p.x < -2 || p.x > W + 2 || p.y < -2 || p.y > H + 2) continue;
    g.beginPath();
    g.arc(p.x, p.y, Math.max(1, 1.15 * dpr), 0, Math.PI * 2);
    g.fill();
  }
  const dev = S(0.52, 0.46);
  const conns = lastConnections.slice(0, 12);
  const drawnLabels: { x: number; y: number }[] = [];
  for (const [idx, c] of conns.entries()) {
    const seed = hashIp(c.ip);
    const px = (seed % 1000) / 1000;
    const py = 0.08 + (((seed >> 3) % 1000) / 1000) * 0.8;
    let best = dots[0];
    let bd = Infinity;
    for (const d of dots) {
      const dd = (d.x - px) ** 2 + (d.y - py) ** 2;
      if (dd < bd) {
        bd = dd;
        best = d;
      }
    }
    const np = S(best.x, best.y);
    const mx = (dev.x + np.x) / 2;
    const my = (dev.y + np.y) / 2 - Math.hypot(np.x - dev.x, np.y - dev.y) * 0.18;
    g.strokeStyle =
      c.protocol === "UDP" ? "rgba(240,78,139,0.55)" : "rgba(10,132,255,0.55)";
    g.lineWidth = 1.4 * dpr;
    g.beginPath();
    g.moveTo(dev.x, dev.y);
    g.quadraticCurveTo(mx, my, np.x, np.y);
    g.stroke();
    if (np.x < -30 || np.x > W + 30 || np.y < -30 || np.y > H + 30) continue;
    const nr = 3.2 * dpr * (0.75 + 0.25 * Math.min(mapView.scale, 2));
    g.beginPath();
    g.arc(np.x, np.y, nr, 0, Math.PI * 2);
    g.fillStyle = c.protocol === "UDP" ? UP_COLOR : DOWN_COLOR;
    g.fill();
    g.strokeStyle = "#fff";
    g.lineWidth = 1.2 * dpr;
    g.stroke();
    const svc = SERVICE_NAMES[c.port];
    const label = svc ? `${c.ip} · ${svc}` : `${c.ip}:${c.port}`;
    const ly = idx % 2 === 0 ? np.y - 9 * dpr : np.y + 16 * dpr;
    const clash = drawnLabels.some(
      (p) => Math.abs(p.x - np.x) < 58 * dpr && Math.abs(p.y - ly) < 13 * dpr,
    );
    if (!clash) {
      drawnLabels.push({ x: np.x, y: ly });
      g.font = `600 ${9.5 * dpr}px system-ui`;
      g.textAlign = "center";
      g.strokeStyle = "rgba(255,255,255,0.85)";
      g.lineWidth = 3 * dpr;
      g.strokeText(label, np.x, ly);
      g.fillStyle = "rgba(29,29,31,0.9)";
      g.fillText(label, np.x, ly);
    }
  }
  // device node: blue rounded tile with pulse glyph
  const s = 24 * dpr;
  const grad = g.createLinearGradient(dev.x - s / 2, dev.y - s / 2, dev.x + s / 2, dev.y + s / 2);
  grad.addColorStop(0, "#3da9ff");
  grad.addColorStop(1, "#0a6cff");
  g.fillStyle = grad;
  rr(g, dev.x - s / 2, dev.y - s / 2, s, s, 6 * dpr);
  g.fill();
  g.strokeStyle = "#fff";
  g.lineWidth = 1.8 * dpr;
  g.lineJoin = "round";
  g.lineCap = "round";
  g.beginPath();
  const pts: [number, number][] = [
    [-0.36, 0], [-0.14, 0], [-0.05, -0.22], [0.06, 0.26], [0.13, 0], [0.36, 0],
  ];
  pts.forEach(([dx, dy], i) => {
    const x = dev.x + dx * s;
    const y = dev.y + dy * s;
    if (i === 0) g.moveTo(x, y);
    else g.lineTo(x, y);
  });
  g.stroke();
  g.fillStyle = "rgba(29,29,31,0.85)";
  g.font = `700 ${10 * dpr}px system-ui`;
  g.textAlign = "center";
  g.fillText("This device", dev.x, dev.y + 22 * dpr);
  if (conns.length === 0) {
    g.fillStyle = "rgba(0,0,0,0.4)";
    g.font = `500 ${11 * dpr}px system-ui`;
    g.fillText("No active remote connections", W / 2, H - 12 * dpr);
  }
}

// ─────────────────────────── polling ───────────────────────────
let pollTimer: number | undefined;
let sessionStart: Date | null = null;
let seedToastShown = false;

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
  lastHistory = r.history;
  lastIfaceStats = r.interface_stats;
  if (r.windows_seed_applied && !seedToastShown) {
    seedToastShown = true;
    toast("Today's data usage loaded from Windows.", 5000);
  }
  drawGraphs();

  const d = fmtRate(r.down_bps, settings.unitMode);
  const u = fmtRate(r.up_bps, settings.unitMode);
  downVal.textContent = d.value;
  downUnit.textContent = d.unit;
  upVal.textContent = u.value;
  upUnit.textContent = u.unit;
  $("dashDownRate").textContent = `${d.value} ${d.unit}`;
  $("dashUpRate").textContent = `${u.value} ${u.unit}`;

  // expanded stats
  $("panelSentToday").textContent = fmtTotal(r.today_tx);
  $("panelRecvToday").textContent = fmtTotal(r.today_rx);
  $("tileDownToday").textContent = "↓ " + fmtTotal(r.today_rx);
  $("tileUpToday").textContent = "↑ " + fmtTotal(r.today_tx);
  $("tileAdapters").textContent = String(r.interfaces.length);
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
  $("todaySplit").textContent = splitLine(r.today_rx, r.today_tx);
  $("todayPeakMini").textContent = peakMiniLine(r.today_peak_rx, settings.unitMode);

  $("monthTotal").textContent = fmtTotal(r.month_rx + r.month_tx);
  $("monthDetail").textContent = `↓ ${fmtTotal(r.month_rx)}  ↑ ${fmtTotal(r.month_tx)}`;
  $("yearTotal").textContent = fmtTotal(r.year_rx + r.year_tx);
  $("yearDetail").textContent = `↓ ${fmtTotal(r.year_rx)}  ↑ ${fmtTotal(r.year_tx)}`;
  $("allTotal").textContent = fmtTotal(r.all_rx + r.all_tx);
  $("allDetail").textContent = `↓ ${fmtTotal(r.all_rx)}  ↑ ${fmtTotal(r.all_tx)}`;

  const quotaPctEl = $("quotaPct");
  const hasQuota = r.quota_total_bytes > 0 && r.quota_pct != null;
  lastQuotaPct = hasQuota ? Math.max(0, r.quota_pct as number) : null;
  $("tileAdaptersWrap").hidden = hasQuota;
  $("tileQuotaWrap").hidden = !hasQuota;
  if (hasQuota) {
    const pct = Math.max(0, r.quota_pct as number);
    const used = r.quota_used_rx + r.quota_used_tx;
    const remaining = Math.max(0, r.quota_total_bytes - used);
    const detail =
      `Used ${fmtTotal(used)} of ${fmtTotal(r.quota_total_bytes)} · ${fmtTotal(remaining)} left this cycle`;
    $("quotaPctBig").textContent = `${Math.round(pct)}%`;
    const qd = $("quotaDetail");
    qd.hidden = false;
    qd.textContent = detail;
    quotaPctEl.textContent = `Quota ${Math.round(pct)}%`;
    quotaPctEl.classList.toggle("warn", pct >= 80);
    $("dashQuota").hidden = false;
    ($("dashQuotaFill") as HTMLElement).style.width = `${Math.min(100, pct).toFixed(1)}%`;
    $("dashQuotaDetail").textContent = detail;
  } else {
    $("quotaDetail").hidden = true;
    quotaPctEl.textContent = "";
    quotaPctEl.classList.remove("warn");
    $("dashQuota").hidden = true;
  }

  const uptimeMin = Math.max(0, Math.floor((Date.now() - sessionStart.getTime()) / 60000));
  const sessionText =
    `Since ${sessionStart.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` +
    ` · ${uptimeMin}m · boot ↓ ${fmtTotal(r.cumulative_rx)} ↑ ${fmtTotal(r.cumulative_tx)}`;
  sessionInfo.textContent = sessionText;
  $("dashSession").textContent = sessionText;

  // dashboard summary + sidebar
  $("dashSentTotal").textContent = fmtTotal(r.today_tx);
  $("dashRecvTotal").textContent = fmtTotal(r.today_rx);
  $("sideUp").textContent = fmtTotal(r.today_tx);
  $("sideDown").textContent = fmtTotal(r.today_rx);
  $("sumUpToday").textContent = fmtTotal(r.today_tx);
  $("sumDownToday").textContent = fmtTotal(r.today_rx);
  $("sumUpToday2").textContent = fmtTotal(r.today_tx);
  $("sumDownToday2").textContent = fmtTotal(r.today_rx);
  $("sumMonth").textContent = fmtTotal(r.month_rx + r.month_tx);
  $("sumYear").textContent = fmtTotal(r.year_rx + r.year_tx);
  $("sumAll").textContent = fmtTotal(r.all_rx + r.all_tx);
  $("sumCounts").textContent = `${r.interfaces.length} adapters monitored`;
  renderTopInterfaces();
  renderIfaceList(false);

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
  $("ifaceTileName").textContent =
    settings.interface === "all" ? "All interfaces" : settings.interface;

  renderAlert();
  renderGraphApps();
  if (settings.mode === "dashboard" && Date.now() - lastConnAt > 5000) {
    lastConnAt = Date.now();
    try {
      lastConnections = await invoke<ConnEndpoint[]>("get_connections");
    } catch {
      lastConnections = [];
    }
  }
}

function renderAlert() {
  const badge = $("alertBadge");
  const title = $("alertTitle");
  const sub = $("alertSub");
  if (lastQuotaPct != null && lastQuotaPct >= 80) {
    badge.textContent = "1";
    badge.className = "alertbadge bad";
    title.textContent = "Quota almost used";
    sub.textContent = `${Math.round(lastQuotaPct)}% of this cycle — tap for summary`;
  } else if (updateAvailableVersion) {
    badge.textContent = "1";
    badge.className = "alertbadge info";
    title.textContent = "Update available";
    sub.textContent = `Version ${updateAvailableVersion} is ready`;
  } else {
    badge.textContent = "0";
    badge.className = "alertbadge ok";
    title.textContent = "All clear";
    sub.textContent = "No alerts right now";
  }
}

function renderGraphApps() {
  const top = topInterfaces(lastIfaceStats, 3);
  const sig = top
    .map((i) => i.name + Math.round((i.rx + i.tx) / 1048576))
    .join("|");
  if (sig === graphAppsSig) return;
  graphAppsSig = sig;
  const maxTotal = Math.max(1, ...lastIfaceStats.map((i) => i.rx + i.tx));
  const colors = ["#0a84ff", "#f04e8b", "#8a5cf6"];
  $("graphApps").innerHTML = top.length
    ? top
        .map((i, idx) => {
          const dw = ((i.rx / maxTotal) * 100).toFixed(1);
          const uw = ((i.tx / maxTotal) * 100).toFixed(1);
          return (
            `<div class="grow2"><span class="gdot" style="background:${colors[idx % 3]}"></span>` +
            `<span class="gname">${esc(i.name)}</span>` +
            `<span class="gbar"><i class="bd" style="width:${dw}%"></i><i class="bu" style="width:${uw}%"></i></span>` +
            `<span class="gval">${fmtTotal(i.rx + i.tx)}</span></div>`
          );
        })
        .join("")
    : `<p class="hint" style="margin:0">No interfaces detected</p>`;
}

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
}

function renderTopInterfaces() {
  const top = topInterfaces(lastIfaceStats, 3);
  $("topInterfaces").innerHTML = top.length
    ? top
        .map(
          (i) =>
            `<div class="topiface"><div class="tname">${esc(i.name)}</div>` +
            `<div class="tvals">↓ ${fmtTotal(i.rx)} down · ↑ ${fmtTotal(i.tx)} up</div></div>`,
        )
        .join("")
    : `<p class="hint">No interfaces detected</p>`;
}

function renderIfaceList(force: boolean) {
  if (settings.mode !== "dashboard") return;
  const query = ifaceSearchEl.value.trim().toLowerCase();
  const sig =
    `${query}|${settings.interface}|${Math.floor(Date.now() / 60000)}|` +
    lastIfaceStats.map((i) => i.name).join(",");
  if (!force && sig === ifaceListSig) return;
  ifaceListSig = sig;
  const filtered = lastIfaceStats.filter(
    (i) => !query || i.name.toLowerCase().includes(query),
  );
  const maxTotal = Math.max(1, ...lastIfaceStats.map((i) => i.rx + i.tx));
  ifaceListEl.innerHTML = filtered.length
    ? filtered
        .map((i) => {
          const dw = ((i.rx / maxTotal) * 100).toFixed(1);
          const uw = ((i.tx / maxTotal) * 100).toFixed(1);
          const sel = i.name === settings.interface ? " selected" : "";
          return `<div class="ifaceitem${sel}" data-name="${esc(i.name).replace(/"/g, "&quot;")}">` +
            `<div class="iname">${esc(i.name)}</div>` +
            `<div class="ivals">↓ ${fmtTotal(i.rx)} · ↑ ${fmtTotal(i.tx)}</div>` +
            `<div class="minibar"><span class="bd" style="width:${dw}%"></span><span class="bu" style="width:${uw}%"></span></div></div>`;
        })
        .join("")
    : `<p class="hint" style="padding:4px 6px">No interfaces match</p>`;
  ifaceListEl.querySelectorAll(".ifaceitem").forEach((el) => {
    el.addEventListener("click", () => {
      selectInterface((el as HTMLElement).dataset.name ?? "all");
    });
  });
}

function selectInterface(v: string) {
  settings.interface = v;
  saveSettings();
  samples.length = 0;
  graphScale = 1024;
  ifaceName.textContent = v === "all" ? "All interfaces" : v;
  $("ifaceTileName").textContent = v === "all" ? "All interfaces" : v;
  ifaceListSig = "";
  void pollOnce();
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

async function fitSize(w: number, h: number): Promise<{ w: number; h: number }> {
  try {
    const sf = await win.scaleFactor();
    const m = await currentMonitor();
    if (!m) return { w, h };
    return {
      w: Math.max(220, Math.min(w, m.workArea.size.width / sf - 16)),
      h: Math.max(160, Math.min(h, m.workArea.size.height / sf - 16)),
    };
  } catch {
    return { w, h };
  }
}

async function setMode(mode: Mode, tab: "stats" | "settings" = settings.tab) {
  // Remember where the mode we're leaving sits, so returning to it later
  // drops the window exactly where it was.
  try {
    const p = await win.outerPosition();
    modePositions[currentMode] = { x: p.x, y: p.y };
    saveModePositions();
  } catch {
    /* ignore */
  }
  settings.mode = mode;
  settings.tab = tab;
  saveSettings();
  pill.dataset.mode = mode;

  compactEl.hidden = mode !== "compact";
  expandedEl.hidden = mode !== "panel";
  dashboardEl.hidden = mode !== "dashboard";
  if (mode === "panel") {
    $("tabStats").classList.toggle("active", tab === "stats");
    $("tabSettings").classList.toggle("active", tab === "settings");
    $("paneStats").hidden = tab !== "stats";
    $("paneSettings").hidden = tab !== "settings";
  }

  const target = mode === "compact" ? COMPACT : mode === "panel" ? PANEL : DASHBOARD;
  const size = await fitSize(target.w, target.h);
  try {
    await win.setSize(new LogicalSize(size.w, size.h));
  } catch {
    /* ignore */
  }
  currentMode = mode;
  const savedPos = modePositions[mode];
  if (savedPos) {
    try {
      await win.setPosition(new PhysicalPosition(savedPos.x, savedPos.y));
    } catch {
      /* ignore */
    }
  }
  await clampIntoWorkArea(size.w, size.h);
  if (mode === "dashboard") {
    ifaceListSig = "";
    renderIfaceList(true);
  }
  drawGraphs();
}

// ─────────────────────────── click-through ───────────────────────────
async function setClickThrough(on: boolean, opts: { warn?: boolean } = {}) {
  settings.clickThrough = on;
  saveSettings();
  document.querySelectorAll(".lockbtn").forEach((b) => b.classList.toggle("on", on));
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
makeDraggable($("dragbar3"));
$("dragbar").addEventListener("dblclick", () =>
  void setMode(settings.mode === "compact" ? "panel" : "compact"),
);

btnExpand.addEventListener("click", () => void setMode("panel", "stats"));
btnCollapse.addEventListener("click", () => void setMode("compact"));
btnLock.addEventListener("click", () => void setClickThrough(!settings.clickThrough));
$("tabStats").addEventListener("click", () => void setMode("panel", "stats"));
$("tabSettings").addEventListener("click", () => void setMode("panel", "settings"));

// dashboard wiring
$("btnDashboard").addEventListener("click", () => void setMode("dashboard"));
$("alertRow").addEventListener("click", () => void setMode("dashboard"));
$("dashSettings").addEventListener("click", () => void setMode("panel", "settings"));
$("dashLock").addEventListener("click", () => void setClickThrough(!settings.clickThrough));
$("dotRed").addEventListener("click", () => void setMode("compact"));
$("dotYellow").addEventListener("click", () => void setMode("panel", "stats"));
$("dotGreen").addEventListener("click", async () => {
  settings.alwaysOnTop = !settings.alwaysOnTop;
  optOnTop.checked = settings.alwaysOnTop;
  saveSettings();
  await win.setAlwaysOnTop(settings.alwaysOnTop).catch(() => undefined);
  syncDotGreen();
});
$("histPrev").addEventListener("click", () => {
  histOffset += 14;
  drawHistoryChart();
});
$("histNext").addEventListener("click", () => {
  histOffset = Math.max(0, histOffset - 14);
  drawHistoryChart();
});

// Chart hover scrubber (reference selection column)
function attachScrubber(canvas: HTMLCanvasElement, buckets: number) {
  canvas.addEventListener("pointermove", (e) => {
    const rect = canvas.getBoundingClientRect();
    const plotW = rect.width - 5;
    if (plotW <= 0) return;
    const b = Math.max(
      0,
      Math.min(buckets - 1, Math.floor(((e.clientX - rect.left) / plotW) * buckets)),
    );
    if (hoverScrub.get(canvas) !== b) {
      hoverScrub.set(canvas, b);
      drawGraphs();
    }
  });
  canvas.addEventListener("pointerleave", () => {
    if (hoverScrub.delete(canvas)) drawGraphs();
  });
}
attachScrubber(graph, 56);
attachScrubber(panelGraphEl, 24);
attachScrubber(dashGraphEl, 40);

// Map pan/zoom (drag to pan, wheel to zoom at cursor, +/- buttons)
{
  const canvas = $("mapCanvas") as HTMLCanvasElement;
  let drag: { sx: number; sy: number; tx: number; ty: number } | null = null;
  canvas.addEventListener("pointerdown", (e) => {
    drag = { sx: e.clientX, sy: e.clientY, tx: mapView.tx, ty: mapView.ty };
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!drag) return;
    const dpr = window.devicePixelRatio || 1;
    mapView = clampMapView(
      {
        scale: mapView.scale,
        tx: drag.tx + (e.clientX - drag.sx) * dpr,
        ty: drag.ty + (e.clientY - drag.sy) * dpr,
      },
      canvas.width,
      canvas.height,
    );
    drawMap();
  });
  const endDrag = () => {
    drag = null;
  };
  canvas.addEventListener("pointerup", endDrag);
  canvas.addEventListener("pointercancel", endDrag);
  canvas.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      const px = (e.clientX - rect.left) * dpr;
      const py = (e.clientY - rect.top) * dpr;
      mapView = zoomMapAt(mapView, px, py, e.deltaY < 0 ? 1.18 : 1 / 1.18, canvas.width, canvas.height);
      drawMap();
    },
    { passive: false },
  );
  $("mapZoomIn").addEventListener("click", () => {
    mapView = zoomMapAt(mapView, canvas.width / 2, canvas.height / 2, 1.35, canvas.width, canvas.height);
    drawMap();
  });
  $("mapZoomOut").addEventListener("click", () => {
    mapView = zoomMapAt(mapView, canvas.width / 2, canvas.height / 2, 1 / 1.35, canvas.width, canvas.height);
    drawMap();
  });
}
ifaceSearchEl.addEventListener("input", () => {
  ifaceListSig = "";
  renderIfaceList(true);
});
function syncDotGreen() {
  $("dotGreen").classList.toggle("off", !settings.alwaysOnTop);
}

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
  (v) => selectInterface(v),
);
const intervalDropdown = buildDropdown(
  "intervalDropdown",
  () => [
    { value: "100", label: "0.1 s" },
    { value: "250", label: "0.25 s" },
    { value: "500", label: "0.5 s" },
    { value: "1000", label: "1 s" },
    { value: "2000", label: "2 s" },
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
  syncDotGreen();
});

const optAutostart = $("optAutostart") as HTMLInputElement;
function syncAutostartUI() {
  optAutostart.checked = settings.autostart;
  $("tbAutostart").classList.toggle("on-green", settings.autostart);
}
async function applyAutostartToggle(on: boolean) {
  try {
    if (on) await autostartEnable();
    else await autostartDisable();
    settings.autostart = on;
    settings.autostartChosen = true;
    saveSettings();
    syncAutostartUI();
    toast(on ? "NetMonitor will start with your system." : "Start-with-system disabled.");
  } catch {
    syncAutostartUI();
    toast("Could not change the start-with-system setting on this system.");
  }
}
optAutostart.addEventListener("change", () => void applyAutostartToggle(optAutostart.checked));
$("tbAutostart").addEventListener("click", () => void applyAutostartToggle(!settings.autostart));
$("tbDashboard").addEventListener("click", () => void setMode("dashboard"));
$("tbLock").addEventListener("click", () => void setClickThrough(!settings.clickThrough));
$("tbQuit").addEventListener("click", () => void invoke("request_quit"));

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


// ── auto-update (checks GitHub Releases; downloads, installs, restarts) ──
function setUpdateStatus(msg: string) {
  $("updateStatus").textContent = msg;
}

let updateInProgress = false;
async function runUpdateCheck(manual: boolean) {
  if (updateInProgress) return;
  updateInProgress = true;
  setUpdateStatus("Checking for updates…");
  try {
    const update = await check({ timeout: 30_000 });
    if (!update) {
      setUpdateStatus(`Up to date (v${APP_VERSION})`);
      if (manual) toast(`You're up to date (v${APP_VERSION}).`);
      return;
    }
    updateAvailableVersion = update.version;
    setUpdateStatus(`v${update.version} available — downloading…`);
    toast(`Update ${update.version} available — downloading…`, 6000);
    let total = 0;
    let downloaded = 0;
    await update.downloadAndInstall((ev) => {
      if (ev.event === "Started") {
        total = ev.data.contentLength ?? 0;
      } else if (ev.event === "Progress") {
        downloaded += ev.data.chunkLength;
        if (total > 0) {
          setUpdateStatus(
            `Downloading v${update.version}… ${Math.round((downloaded / total) * 100)}%`,
          );
        }
      } else if (ev.event === "Finished") {
        setUpdateStatus("Installed — restarting…");
      }
    });
    toast("Update installed — restarting NetMonitor…", 4000);
    setTimeout(() => {
      void relaunch().catch(() => undefined);
    }, 1500);
  } catch {
    setUpdateStatus("Update check failed (offline?)");
    if (manual) toast("Update check failed — check your connection and try again.");
  } finally {
    updateInProgress = false;
  }
}

const optAutoUpdate = $("optAutoUpdate") as HTMLInputElement;
optAutoUpdate.addEventListener("change", () => {
  settings.autoUpdate = optAutoUpdate.checked;
  saveSettings();
  setUpdateStatus(
    settings.autoUpdate
      ? "Auto-update on — checks shortly after launch."
      : "Auto-update off — use Check now below.",
  );
});
$("btnCheckUpdate").addEventListener("click", () => void runUpdateCheck(true));
$("versionLine").textContent = `NetMonitor v${APP_VERSION} by Don PELY — GPL-3.0`;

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
      void setMode("panel", "stats");
      break;
    case "dashboard":
      void setMode("dashboard");
      break;
    case "settings":
      void setMode("panel", "settings");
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

window.addEventListener("resize", drawGraphs);

// ─────────────────────────── tray events ───────────────────────────
void listen("netmonitor:expand", () => void setMode("panel", "stats"));
void listen("netmonitor:dashboard", () => void setMode("dashboard"));
void listen("netmonitor:settings", () => void setMode("panel", "settings"));
void listen("netmonitor:stats-changed", () => void pollOnce());
void listen<boolean>("netmonitor:autostart-changed", (e) => {
  settings.autostart = e.payload === true;
  settings.autostartChosen = true;
  syncAutostartUI();
  saveSettings();
});

void listen<boolean>("netmonitor:click-through", (e) => {
  const on = e.payload === true;
  settings.clickThrough = on;
  saveSettings();
  document.querySelectorAll(".lockbtn").forEach((b) => b.classList.toggle("on", on));
  optClickThrough.checked = on;
  if (on) {
    toast(
      "Click-through lock ON — clicks pass through the widget. Unlock via the tray icon menu or press Ctrl+Alt+M.",
      7000,
    );
  }
});

// ─────────────────────────── init ───────────────────────────
/**
 * Auto-start resolution runs AFTER first paint + polling (see init):
 * every plugin call is timeout-raced so a slow/hung IPC can never
 * freeze startup. When ON is desired we always rewrite the OS
 * registration with the CURRENT exe path (stale-path fix), clear any
 * Windows "disabled in Startup settings" block, and verify once.
 */
async function initAutostart() {
  try {
    const osEnabled = await withTimeout(autostartIsEnabled(), 3000, false);
    const decision = resolveAutostart(osEnabled, settings.autostartChosen, settings.autostart);
    if (decision.enable) {
      await withTimeout(autostartEnable(), 3000, undefined);
      try {
        await withTimeout(invoke("clear_startup_block"), 2000, false);
      } catch {
        /* non-Windows / unavailable: ignore */
      }
      if (!(await withTimeout(autostartIsEnabled(), 3000, false))) {
        await withTimeout(autostartEnable(), 3000, undefined);
      }
    } else if (decision.disable) {
      await withTimeout(autostartDisable(), 3000, undefined);
    }
    settings.autostart = decision.autostart;
    settings.autostartChosen = decision.chosen;
    syncAutostartUI();
    saveSettings();
    if (decision.notify) {
      setTimeout(
        () =>
          toast(
            "NetMonitor will now start automatically with Windows. Turn this off anytime in Settings or the tray menu.",
            6500,
          ),
        800,
      );
    }
  } catch {
    syncAutostartUI();
  }
}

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
  document.querySelectorAll(".lockbtn").forEach((b) => b.classList.remove("on"));
  syncDotGreen();
  // No taskbar button — tray icon only (config alone didn't apply on
  // Windows). Fire-and-forget: startup must never stall on IPC.
  void win.setSkipTaskbar(true).catch(() => undefined);

  // restore saved per-mode positions (migrating the legacy single position)
  try {
    const rawPos = localStorage.getItem(POSITIONS_KEY);
    if (rawPos) {
      modePositions = JSON.parse(rawPos) as Partial<Record<Mode, { x: number; y: number }>>;
    } else {
      const legacy = localStorage.getItem(POS_KEY);
      if (legacy) modePositions[settings.mode] = JSON.parse(legacy) as { x: number; y: number };
    }
    const saved = modePositions[settings.mode];
    if (saved) await win.setPosition(new PhysicalPosition(saved.x, saved.y));
  } catch {
    /* bottom-right default from Rust stands */
  }
  void win.onMoved(({ payload }) => {
    try {
      const p = payload as unknown as { x: number; y: number };
      modePositions[currentMode] = { x: p.x, y: p.y };
      saveModePositions();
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
  await setMode(settings.mode, settings.tab);

  restartPolling();
  await pollOnce();
  drawGraphs();

  // Auto-start resolution after the UI is already live (timeout-guarded).
  void initAutostart();

  // Auto-update: quiet once-per-day startup check (announces itself only
  // if an update exists; the daily guard prevents relaunch loops if an
  // install ever fails to take).
  ($("optAutoUpdate") as HTMLInputElement).checked = settings.autoUpdate;
  setUpdateStatus(
    settings.autoUpdate
      ? "Auto-update on — checks once a day after launch."
      : "Auto-update off — use Check now below.",
  );
  if (settings.autoUpdate) {
    const todayStr = new Date().toLocaleDateString("en-CA");
    if (settings.lastAutoCheckDate !== todayStr) {
      settings.lastAutoCheckDate = todayStr;
      saveSettings();
      setTimeout(() => void runUpdateCheck(false), 6000);
    }
  }
}

void init();
