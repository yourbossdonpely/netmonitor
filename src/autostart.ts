// Pure auto-start decision logic (tested in tests/autostart.test.ts).
//
// Policy: auto-start defaults ON for first-run users (announced once).
// Once the user has explicitly chosen, that choice is respected forever.
// Whenever the desired end state is ON, `enable` is true so the caller
// re-writes the OS registration with the CURRENT executable path every
// launch — a stale path (app moved/upgraded/reinstalled elsewhere) is
// the classic "doesn't start with Windows" failure, and existence-only
// checks cannot detect it. Symmetrically, `disable` enforces OFF when
// the OS entry drifted back on.

export interface AutostartDecision {
  /** Call the OS autostart enable() (writes/refreshes the registration) */
  enable: boolean;
  /** Call the OS autostart disable() */
  disable: boolean;
  /** Effective autostart state to store in settings + show in UI */
  autostart: boolean;
  /** Persisted "user/auto decision made" flag after this resolution */
  chosen: boolean;
  /** Show the one-time explanatory toast */
  notify: boolean;
}

/**
 * Race a promise against a timeout, resolving to `fallback` on timeout or
 * rejection. Startup must never stall on a slow plugin IPC call.
 */
export async function withTimeout<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(fallback), ms);
  });
  try {
    return await Promise.race([p, timeout]);
  } catch {
    return fallback;
  } finally {
    clearTimeout(timer);
  }
}

export function resolveAutostart(
  osEnabled: boolean,
  chosen: boolean | undefined,
  uiAutostart = false,
): AutostartDecision {
  if (chosen) {
    if (uiAutostart) {
      // Desired ON (covers: already on, drifted off, stale path) — refresh.
      return { enable: true, disable: false, autostart: true, chosen: true, notify: false };
    }
    // Desired OFF — enforce if the OS entry is somehow present.
    return {
      enable: false,
      disable: osEnabled,
      autostart: false,
      chosen: true,
      notify: false,
    };
  }
  if (osEnabled) {
    // Enabled outside the UI (e.g. tray on an older version): refresh
    // the registration path, record the choice, stay silent.
    return { enable: true, disable: false, autostart: true, chosen: true, notify: false };
  }
  // First run, never chosen, currently off -> turn it on and announce it.
  return { enable: true, disable: false, autostart: true, chosen: true, notify: true };
}
