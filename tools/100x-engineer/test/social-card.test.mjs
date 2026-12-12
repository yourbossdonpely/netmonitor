// The social preview is uploaded by hand in Settings, so nothing in CI would notice it going stale or being the wrong
// size until someone shares a link. These tests hold the file to the two things GitHub checks and the words it says.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { CARD, page } from '../scripts/social-card.mjs';
import { ROOT } from './helpers.mjs';

const file = path.join(ROOT, 'docs', 'img', 'brand', 'social-preview.png');
const bytes = fs.readFileSync(file);

test('the social preview is the 1280 by 640 PNG GitHub asks for, and small enough to take', () => {
  assert.deepEqual([...bytes.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 'a PNG, not a JPEG renamed');
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  assert.deepEqual([width, height], [CARD.width, CARD.height], 'the file matches the size the script draws');
  assert.deepEqual([width, height], [1280, 640], 'the size GitHub recommends for a social preview');
  assert.ok(bytes.length < 1000000, `GitHub takes up to 1 MB, this is ${bytes.length} bytes`);
});

// The words are pinned word for word: the picture is the first thing a reader sees, and a card that says something the
// README does not is worse than no card. The three lines are pinned as a set because the card holds exactly three.
test('the card carries the mask, the wordmark, who built it, and the three things it does', () => {
  assert.equal(CARD.wordmark, '100x', 'the name as the README and the command write it');
  assert.equal(CARD.label, 'ENGINEER SKILL');
  assert.equal(CARD.byline, '18 months of engineering research and development at Cursor / SpaceXSI');
  assert.equal(CARD.intro, 'A systematic approach to making coding agents reliable');
  // The number is pinned, so a card cannot keep claiming a score the project no longer holds.
  assert.deepEqual(CARD.scorecard, { label: 'OpenSSF Scorecard', score: 9 });
  assert.deepEqual(CARD.points, [
    'Automatically formalize requirements into internal invariants',
    'Eliminate endless back-and-forth with agents',
    'Solve the last 10% of complex engineering work',
  ]);
  const html = page('data:image/png;base64,AA==');
  for (const word of [CARD.wordmark, CARD.label, CARD.byline, CARD.intro, ...CARD.points]) {
    assert.ok(html.includes(word), `the page draws ${word}`);
  }
  assert.ok(html.includes(CARD.scorecard.label), 'the scorecard badge is drawn');
  assert.ok(html.includes(CARD.scorecard.score + '/10'), 'the chip shows the score out of ten');
  assert.ok(!html.includes('VERIFIED BY CONSTRUCTION'), 'the line the card used to carry is gone');
  assert.ok(!html.includes('ONE PROMPT'), 'nothing sits under the last line');
  assert.ok(!html.includes('13 SKILLS'), 'no footer on the card');
});