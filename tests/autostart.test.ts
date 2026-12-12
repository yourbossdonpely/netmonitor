// TDD tests for the auto-start decision (src/autostart.ts).
// Run: node --test tests/autostart.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveAutostart, withTimeout } from "../src/autostart.ts";

test("fresh install (OS off, never chosen): enable autostart and notify once", () => {
  const r = resolveAutostart(false, undefined);
  assert.equal(r.enable, true);
  assert.equal(r.autostart, true);
  assert.equal(r.chosen, true);
  assert.equal(r.notify, true);
});

test("fresh install but OS already on (enabled via tray on old version): refresh registration path, mark chosen, no toast", () => {
  const r = resolveAutostart(true, undefined);
  assert.equal(r.enable, true); // rewrite Run entry with the CURRENT exe path (stale-path fix)
  assert.equal(r.autostart, true);
  assert.equal(r.chosen, true);
  assert.equal(r.notify, false);
  assert.equal(r.disable, false);
});

test("user previously turned it off (chosen, OS off): stay off, never re-enable", () => {
  const r = resolveAutostart(false, true);
  assert.equal(r.enable, false);
  assert.equal(r.autostart, false);
  assert.equal(r.chosen, true);
  assert.equal(r.notify, false);
});

test("user previously turned it on (chosen, OS on): refresh registration path every launch", () => {
  const r = resolveAutostart(true, true, true);
  assert.equal(r.enable, true);
  assert.equal(r.autostart, true);
  assert.equal(r.chosen, true);
  assert.equal(r.notify, false);
  assert.equal(r.disable, false);
});

test("drift the other way (chosen off in UI, OS still on): disable explicitly", () => {
  const r = resolveAutostart(true, true, false);
  assert.equal(r.enable, false);
  assert.equal(r.disable, true);
  assert.equal(r.autostart, false);
  assert.equal(r.notify, false);
});

test("registry drift (chosen on, UI on, OS off): self-heal by re-enabling silently", () => {
  const r = resolveAutostart(false, true, true);
  assert.equal(r.enable, true);
  assert.equal(r.autostart, true);
  assert.equal(r.chosen, true);
  assert.equal(r.notify, false);
});

test("withTimeout: fast promise resolves its value", async () => {
  assert.equal(await withTimeout(Promise.resolve(42), 1000, 0), 42);
});

test("withTimeout: slow promise falls back after the timeout", async () => {
  const never = new Promise<number>(() => {});
  assert.equal(await withTimeout(never, 20, 7), 7);
});

test("withTimeout: rejection falls back instead of rejecting", async () => {
  assert.equal(
    await withTimeout(Promise.reject(new Error("boom")), 1000, 3),
    3,
  );
});

test("user turned it off in UI (chosen, UI off, OS off): never self-heal", () => {
  const r = resolveAutostart(false, true, false);
  assert.equal(r.enable, false);
  assert.equal(r.autostart, false);
});
