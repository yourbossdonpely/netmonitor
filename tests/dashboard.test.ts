// TDD tests for dashboard pure helpers (src/dashboard.ts).
// Run: node --test tests/dashboard.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  windowHistory,
  topInterfaces,
  clampMapView,
  zoomMapAt,
  worldToScreen,
} from "../src/dashboard.ts";

const days = Array.from({ length: 20 }, (_, i) => ({
  date: `2026-12-${String(20 - i).padStart(2, "0")}`,
  rx: (20 - i) * 1000,
  tx: (20 - i) * 100,
}));

test("windowHistory: offset 0 returns the most recent `count` days", () => {
  const w = windowHistory(days, 0, 14);
  assert.equal(w.days.length, 14);
  assert.equal(w.days[0].date, "2026-12-20");
  assert.equal(w.hasOlder, true);
  assert.equal(w.hasNewer, false);
});

test("windowHistory: totals sum rx/tx over the window only", () => {
  const w = windowHistory(days, 0, 2);
  assert.equal(w.downTotal, 39000);
  assert.equal(w.upTotal, 3900);
});

test("windowHistory: paging older shifts the window and clamps at the end", () => {
  const w = windowHistory(days, 18, 14);
  assert.equal(w.days.length, 2);
  assert.equal(w.hasOlder, false);
  assert.equal(w.hasNewer, true);
});

test("windowHistory: empty history yields an empty window", () => {
  const w = windowHistory([], 0, 14);
  assert.deepEqual(w.days, []);
  assert.equal(w.downTotal, 0);
  assert.equal(w.upTotal, 0);
});

test("zoomMapAt: world point under the cursor stays under the cursor", () => {
  const w = 800;
  const h = 400;
  const z = zoomMapAt({ scale: 1, tx: 0, ty: 0 }, 200, 100, 2, w, h);
  assert.equal(z.scale, 2);
  const s = worldToScreen(z, 0.25, 0.25, w, h);
  assert.ok(Math.abs(s.x - 200) < 0.001 && Math.abs(s.y - 100) < 0.001);
});

test("clampMapView: scale clamped to 1..4 and pan kept covering the canvas", () => {
  assert.equal(clampMapView({ scale: 99, tx: 0, ty: 0 }, 800, 400).scale, 4);
  assert.equal(clampMapView({ scale: 0.2, tx: 50, ty: 50 }, 800, 400).scale, 1);
  const c = clampMapView({ scale: 2, tx: 100, ty: -99999 }, 800, 400);
  assert.equal(c.tx, 0);
  assert.equal(c.ty, 400 - 800);
});

test("topInterfaces: sorts by total desc and truncates", () => {
  const list = [
    { name: "Wi-Fi", rx: 100, tx: 50 },
    { name: "Ethernet", rx: 10_000, tx: 2_000 },
    { name: "Tunnel", rx: 500, tx: 500 },
  ];
  const top = topInterfaces(list, 2);
  assert.deepEqual(top.map((i) => i.name), ["Ethernet", "Tunnel"]);
});
