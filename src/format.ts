// Pure formatting helpers for NetMonitor (extracted for testability).
// Rates auto-scale B/s → KB/s → MB/s → GB/s… (bytes) or
// b/s → Kb/s → Mb/s → Gb/s… (bits, decimal). Totals use byte units.

export type UnitMode = "bytes" | "bits";

export function fmtNum(v: number): string {
  if (!isFinite(v) || v <= 0) return "0";
  if (v < 10) return v.toFixed(1);
  return Math.round(v).toString();
}

const BYTE_UNITS = ["B", "KB", "MB", "GB", "TB", "PB"];
const BIT_UNITS = ["b", "Kb", "Mb", "Gb", "Tb", "Pb"];

export function scaleTier(v: number, base: number, maxTier: number): [number, number] {
  let tier = 0;
  while (v >= base && tier < maxTier) {
    v /= base;
    tier++;
  }
  return [v, tier];
}

/** bytes/sec -> {value, unit} auto-scaled, e.g. {value:"17", unit:"MB/s"}. */
export function fmtRate(bytesPerSec: number, mode: UnitMode): { value: string; unit: string } {
  if (mode === "bits") {
    const [v, t] = scaleTier(bytesPerSec * 8, 1000, BIT_UNITS.length - 1);
    return { value: fmtNum(v), unit: `${BIT_UNITS[t]}/s` };
  }
  const [v, t] = scaleTier(bytesPerSec, 1024, BYTE_UNITS.length - 1);
  return { value: fmtNum(v), unit: `${BYTE_UNITS[t]}/s` };
}

/** Byte amount -> {value, unit} (totals are always shown in byte units). */
export function fmtTotalParts(bytes: number): { value: string; unit: string } {
  const [v, t] = scaleTier(bytes, 1024, BYTE_UNITS.length - 1);
  return { value: fmtNum(v), unit: BYTE_UNITS[t] };
}

/** Byte amount -> "32 MB" style string. */
export function fmtTotal(bytes: number): string {
  const p = fmtTotalParts(bytes);
  return `${p.value} ${p.unit}`;
}

/** Peak today as two separate one-line strings (avoids mid-unit wrapping). */
export function peakLines(downBps: number, upBps: number, mode: UnitMode): [string, string] {
  const d = fmtRate(downBps, mode);
  const u = fmtRate(upBps, mode);
  return [`↓ ${d.value} ${d.unit}`, `↑ ${u.value} ${u.unit}`];
}

/** Compact footer detail: "↓ 31 MB · ↑ 1.5 MB". */
export function splitLine(rx: number, tx: number): string {
  return `↓ ${fmtTotal(rx)} · ↑ ${fmtTotal(tx)}`;
}

/** Compact footer peak: "peak ↓ 16 MB/s". */
export function peakMiniLine(peakRx: number, mode: UnitMode): string {
  const f = fmtRate(peakRx, mode);
  return `peak ↓ ${f.value} ${f.unit}`;
}

export function fmtDateShort(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return iso;
  return new Date(y, m - 1, d).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}
