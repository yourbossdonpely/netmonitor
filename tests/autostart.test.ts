// TDD tests for the auto-start decision (src/autostart.ts).
// Run: node --test tests/autostart.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveAutostart } from "../src/autostart.ts";

test("fresh install (OS off, never chosen): enable autostart and notify once", () => {
  const r = resolveAutostart(false, undefined);
  assert.equal(r.enable, true);
  assert.equal(r.autostart, true);
  assert.equal(r.chosen, true);
  assert.equal(r.notify, true);
});

test("fresh install but OS already on (enabled via tray on old version): keep, mark chosen, no toast", () => {
  const r = resolveAutostart(true, undefined);
  assert.equal(r.enable, false);
  assert.equal(r.autostart, true);
  assert.equal(r.chosen, true);
  assert.equal(r.notify, false);
});

test("user previously turned it off (chosen, OS off): stay off, never re-enable", () => {
  const r = resolveAutostart(false, true);
  assert.equal(r.enable, false);
  assert.equal(r.autostart, false);
  assert.equal(r.chosen, true);
  assert.equal(r.notify, false);
});

test("user previously turned it on (chosen, OS on): stay on", () => {
  const r = resolveAutostart(true, true);
  assert.equal(r.enable, false);
  assert.equal(r.autostart, true);
  assert.equal(r.chosen, true);
  assert.equal(r.notify, false);
});
