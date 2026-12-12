// Pure auto-start decision logic (tested in tests/autostart.test.ts).
//
// Policy: on first run (user never chose), enable auto-start and tell the
// user once. Once the user has explicitly chosen (toggle in Settings or
// tray menu), respect their choice forever — never re-enable against it.

export interface AutostartDecision {
  /** Call the OS autostart enable() */
  enable: boolean;
  /** Effective autostart state to store in settings + show in UI */
  autostart: boolean;
  /** Persisted "user/auto decision made" flag after this resolution */
  chosen: boolean;
  /** Show the one-time explanatory toast */
  notify: boolean;
}

export function resolveAutostart(
  osEnabled: boolean,
  chosen: boolean | undefined,
  uiAutostart = false,
): AutostartDecision {
  if (chosen) {
    // User has decided before. If they switched it ON but the OS entry has
    // since drifted away (e.g. registry cleaned), self-heal silently.
    if (uiAutostart && !osEnabled) {
      return { enable: true, autostart: true, chosen: true, notify: false };
    }
    return { enable: false, autostart: osEnabled, chosen: true, notify: false };
  }
  if (osEnabled) {
    // Enabled outside the UI (e.g. tray on an older version) — keep + record.
    return { enable: false, autostart: true, chosen: true, notify: false };
  }
  // First run, never chosen, currently off -> turn it on and announce it.
  return { enable: true, autostart: true, chosen: true, notify: true };
}
