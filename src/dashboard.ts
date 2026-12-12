// Pure helpers for the dashboard (history paging, top interfaces).
// Tested in tests/dashboard.test.ts.

export interface DayLike {
  date: string;
  rx: number;
  tx: number;
}

export interface IfaceLike {
  name: string;
  rx: number;
  tx: number;
}

/**
 * Slice a newest-first history into a paged window.
 * offset 0 = most recent `count` days; larger offsets page into the past.
 */
export function windowHistory<T extends DayLike>(
  history: T[],
  offset: number,
  count: number,
): { days: T[]; downTotal: number; upTotal: number; hasOlder: boolean; hasNewer: boolean } {
  const start = Math.max(0, Math.min(offset, Math.max(0, history.length - 1)));
  const days = history.slice(start, start + count);
  let downTotal = 0;
  let upTotal = 0;
  for (const d of days) {
    downTotal += d.rx;
    upTotal += d.tx;
  }
  return {
    days,
    downTotal,
    upTotal,
    hasOlder: start + days.length < history.length,
    hasNewer: start > 0,
  };
}

/** Zoom/pan view state for the connection map (screen = world*scale + t). */
export interface MapView {
  scale: number;
  tx: number;
  ty: number;
}

export function clampMapView(v: MapView, w: number, h: number): MapView {
  const scale = Math.min(4, Math.max(1, v.scale));
  return {
    scale,
    tx: Math.min(0, Math.max(w - w * scale, v.tx)),
    ty: Math.min(0, Math.max(h - h * scale, v.ty)),
  };
}

/** Zoom by `factor` keeping the world point under (px, py) stationary. */
export function zoomMapAt(v: MapView, px: number, py: number, factor: number, w: number, h: number): MapView {
  const ns = Math.min(4, Math.max(1, v.scale * factor));
  const tx = px - (px - v.tx) * (ns / v.scale);
  const ty = py - (py - v.ty) * (ns / v.scale);
  return clampMapView({ scale: ns, tx, ty }, w, h);
}

export function worldToScreen(v: MapView, wx: number, wy: number, w: number, h: number) {
  return { x: wx * w * v.scale + v.tx, y: wy * h * v.scale + v.ty };
}

/** Interfaces sorted by total traffic (rx+tx) descending, truncated to n. */
export function topInterfaces<T extends IfaceLike>(list: T[], n: number): T[] {
  return [...list].sort((a, b) => b.rx + b.tx - (a.rx + a.tx)).slice(0, n);
}
