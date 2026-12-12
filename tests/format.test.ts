// TDD tests for NetMonitor formatting helpers (src/format.ts).
// Run: node --test tests/format.test.ts   (Node >= 22, type stripping)
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  fmtRate,
  fmtTotalParts,
  fmtTotal,
  peakLines,
  fmtDateShort,
  splitLine,
  peakMiniLine,
} from "../src/format.ts";

test("fmtRate: zero bytes/s stays 0 B/s", () => {
  assert.deepEqual(fmtRate(0, "bytes"), { value: "0", unit: "B/s" });
});

test("fmtRate: sub-KB rate stays in B/s", () => {
  assert.deepEqual(fmtRate(512, "bytes"), { value: "512", unit: "B/s" });
});

test("fmtRate: 1024 B/s becomes 1.0 KB/s", () => {
  assert.deepEqual(fmtRate(1024, "bytes"), { value: "1.0", unit: "KB/s" });
});

test("fmtRate: 17 MiB/s auto-scales to MB/s", () => {
  assert.deepEqual(fmtRate(17 * 1024 * 1024, "bytes"), {
    value: "17",
    unit: "MB/s",
  });
});

test("fmtRate: bits mode multiplies by 8 and uses decimal tiers", () => {
  assert.deepEqual(fmtRate(1_000_000, "bits"), { value: "8.0", unit: "Mb/s" });
  assert.deepEqual(fmtRate(125_000_000, "bits"), { value: "1.0", unit: "Gb/s" });
});

test("fmtTotalParts: 32 MiB total is 32 MB (for the compact-mode total)", () => {
  assert.deepEqual(fmtTotalParts(32 * 1024 * 1024), { value: "32", unit: "MB" });
});

test("fmtTotalParts: grows to GB for large totals", () => {
  assert.deepEqual(fmtTotalParts(2 * 1024 * 1024 * 1024), {
    value: "2.0",
    unit: "GB",
  });
});

test("fmtTotal: zero is 0 B", () => {
  assert.equal(fmtTotal(0), "0 B");
});

test("peakLines: down and up peaks are separate one-line strings (no mid-unit wrap)", () => {
  assert.deepEqual(peakLines(17 * 1024 * 1024, 665 * 1024, "bytes"), [
    "↓ 17 MB/s",
    "↑ 665 KB/s",
  ]);
});

test("fmtDateShort: ISO date renders as short local date", () => {
  assert.equal(fmtDateShort("2026-12-11"), "Dec 11");
});

test("splitLine: compact footer shows download and upload totals", () => {
  assert.equal(splitLine(31 * 1024 * 1024, 1536 * 1024), "↓ 31 MB · ↑ 1.5 MB");
});

test("peakMiniLine: compact footer shows the download peak", () => {
  assert.equal(peakMiniLine(16 * 1024 * 1024, "bytes"), "peak ↓ 16 MB/s");
  assert.equal(peakMiniLine(0, "bytes"), "peak ↓ 0 B/s");
});
