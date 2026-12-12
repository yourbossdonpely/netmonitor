import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { checkTriage } from '../lib/review.mjs';
import { closeRound, editedAfterClose, findingsFile, readState, roundDir, roundStatus, startRound, triageFile } from '../lib/rounds.mjs';
import { cli, sandbox } from './helpers.mjs';
import { FINDINGS, TRIAGE, makeProject, runJson } from './projects.mjs';

const TOTAL = 3;
const slots = (box) => readState(box.project).entries.map((entry) => entry.slot);

function projectDir(box) {
  fs.mkdirSync(path.join(box.project, '.100x', 'review'), { recursive: true });
  return box.project;
}

// One round the way a run holds it: the brief starts it, the judge writes findings, triage closes it.
function holdRound(root, label) {
  startRound(root, TOTAL);
  fs.writeFileSync(findingsFile(root), `${FINDINGS}\nRound ${label}.\n`);
  fs.writeFileSync(triageFile(root), TRIAGE);
  return closeRound(root, TOTAL, checkTriage(root));
}

const proof = (file) => fs.appendFileSync(file, '\nProof: test/x.test.mjs, line 12\n');

test('findings written to after the round closed are still that round, so it holds one entry', () => {
  const box = sandbox();
  const root = projectDir(box);
  for (const label of ['one', 'two', 'three']) holdRound(root, label);
  assert.deepEqual(slots(box), [1, 2, 3]);
  proof(findingsFile(root));
  proof(path.join(roundDir(root, 3), 'findings.md'));
  const status = roundStatus(root, TOTAL);
  assert.equal(status.inProgress, false, 'an edit is not a round');
  assert.equal(status.done, true);
  assert.equal(closeRound(root, TOTAL, checkTriage(root)), null, 'nothing is left to close');
  assert.deepEqual(slots(box), [1, 2, 3]);
  box.cleanup();
});

test('an edit to the open findings of a round that closed early does not mint the next round', () => {
  const box = sandbox();
  const root = projectDir(box);
  holdRound(root, 'one');
  proof(findingsFile(root));
  const status = roundStatus(root, TOTAL);
  assert.equal(status.inProgress, false);
  assert.equal(status.next, 2, 'round 2 is still to come');
  assert.equal(status.done, false, 'so the rounds are not done');
  assert.equal(closeRound(root, TOTAL, checkTriage(root)), null);
  assert.deepEqual(slots(box), [1]);
  box.cleanup();
});

test('a brief after the close starts the next round, and what the judge writes then is that round', () => {
  const box = sandbox();
  const root = projectDir(box);
  holdRound(root, 'one');
  proof(findingsFile(root));
  const started = startRound(root, TOTAL);
  assert.equal(started.fresh, true);
  assert.equal(started.slot, 2);
  assert.equal(fs.existsSync(findingsFile(root)), false, 'the closed round is cleared');
  fs.writeFileSync(findingsFile(root), `${FINDINGS}\nRound two.\n`);
  fs.writeFileSync(triageFile(root), TRIAGE);
  assert.equal(roundStatus(root, TOTAL).inProgress, true);
  assert.equal(closeRound(root, TOTAL, checkTriage(root)).slot, 2);
  assert.deepEqual(slots(box), [1, 2]);
  box.cleanup();
});

test('editedAfterClose names the rounds whose findings changed, in the archive or in the open copy of the last one', () => {
  const box = sandbox();
  const root = projectDir(box);
  holdRound(root, 'one');
  holdRound(root, 'two');
  assert.deepEqual(editedAfterClose(root), []);
  proof(path.join(roundDir(root, 1), 'findings.md'));
  assert.deepEqual(editedAfterClose(root), [1], 'the archive of round 1');
  proof(findingsFile(root));
  assert.deepEqual(editedAfterClose(root), [1, 2], 'the open copy belongs to round 2 until a brief starts round 3');
  startRound(root, TOTAL);
  proof(findingsFile(root));
  assert.deepEqual(editedAfterClose(root), [1], 'findings of a round that is open are no closed round');
  box.cleanup();
});

test('editedAfterClose names a closed round whose archived findings were emptied', () => {
  const box = sandbox();
  const root = projectDir(box);
  holdRound(root, 'one');
  holdRound(root, 'two');
  fs.writeFileSync(path.join(roundDir(root, 1), 'findings.md'), '');
  assert.deepEqual(editedAfterClose(root), [1], 'an emptied archive is a change, while round 2 still holds');
  box.cleanup();
});

test('finish counts a round once when its findings were written to after the close, and says so', () => {
  const box = sandbox();
  makeProject(box, { rounds: 1, run: runJson() });
  assert.equal(cli(['triage'], { cwd: box.project, env: box.env }).code, 0);
  proof(path.join(box.project, '.100x', 'review', 'findings.md'));
  const finished = cli(['finish'], { cwd: box.project, env: box.env });
  assert.equal(finished.code, 0, finished.err + finished.out);
  assert.match(finished.out, /warn\s+the findings of round 1 were changed after it closed\. The counts are the ones from the close/);
  assert.match(finished.out, /Judge rounds: 1 of 1 done/);
  assert.deepEqual(slots(box), [1], 'finish did not close the round a second time');
  box.cleanup();
});
