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

/** Interfaces sorted by total traffic (rx+tx) descending, truncated to n. */
export function topInterfaces<T extends IfaceLike>(list: T[], n: number): T[] {
  return [...list].sort((a, b) => b.rx + b.tx - (a.rx + a.tx)).slice(0, n);
}
