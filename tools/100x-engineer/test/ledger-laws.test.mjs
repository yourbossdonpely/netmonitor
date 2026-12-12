import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { cli, ROOT, sandbox, write } from './helpers.mjs';

// Five things the ledger relies on and no row used to say. Each runs the real command in a throwaway project, the way a person would.

const CHECKER = path.join(ROOT, 'skills', '100x', 'assets', 'property-checker.mjs');
const RED = 'FAIL  guard:pay. the model forbids pay(3) but the implementation accepted it\n';
const PROPERTY = 'Refunded never exceeds paid and paid never exceeds the total';
const NOTE = 'read the code, nothing in it changed since the last sync';
const verify = (box, ...args) => cli(['verify', '--root', box.project, ...args], { cwd: box.project, env: box.env });
const at = (box, ...parts) => path.join(box.project, ...parts);
const lines = (box, name) => fs.readFileSync(at(box, 'verify', name), 'utf8').split('\n').filter(Boolean);

function project({ run = true } = {}) {
  const box = sandbox();
  fs.mkdirSync(at(box, 'verify'), { recursive: true });
  fs.copyFileSync(CHECKER, at(box, 'verify', 'check.mjs'));
  const added = verify(box, 'add', 'order-money', '--kind', 'invariant', '--property', PROPERTY, '--covers', 'verify/check.mjs', '--command', 'node verify/check.mjs', '--level', 'exhaustive');
  assert.equal(added.code, 0, added.err);
  write(at(box, 'verify', 'red', 'order-money.txt'), RED);
  if (run) assert.equal(verify(box, 'run').code, 0);
  return box;
}

test('verify/history.tsv only grows: no command of 100x verify changes or removes a line it already held', () => {
  const box = project();
  const steps = [
    ['status'],
    ['run'],
    ['sync', 'order-money', '--note', NOTE],
    ['history', 'order-money'],
    ['amend', 'order-money', '--property', 'Refunded never exceeds paid', '--evidence', 'the sentence was longer than the promise, commit abc1234'],
    ['run'],
    ['waive', 'verify/red', '--why', 'a folder of failing output has no property that a person can state'],
    ['retire', 'order-money', '--why', 'orders moved to another service'],
  ];
  let before = lines(box, 'history.tsv');
  assert.ok(before.length >= 3, 'the project starts with a header and the lines of add and run');
  for (const step of steps) {
    verify(box, ...step);
    const after = lines(box, 'history.tsv');
    assert.deepEqual(after.slice(0, before.length), before, `after "100x verify ${step.join(' ')}" every earlier line is as it was`);
    before = after;
  }
  assert.ok(before.length >= 7, 'the steps wrote their lines at the end');
  box.cleanup();
});

test('a second sync of a row that holds changes no cell of the ledger', () => {
  const box = project();
  const ledger = () => fs.readFileSync(at(box, 'verify', 'ledger.tsv'), 'utf8');
  assert.equal(verify(box, 'sync', 'order-money', '--note', NOTE).code, 0);
  const once = ledger();
  assert.equal(verify(box, 'sync', 'order-money', '--note', NOTE).code, 0);
  assert.equal(ledger(), once, 'the ledger is the same after the second sync');
  assert.match(verify(box, 'status').out, /^holds +order-money/m);
  box.cleanup();
});

test('verify status exits 0 only when every row holds or is waived, and 1 for an empty ledger and for each state that needs work', () => {
  const box = sandbox();
  fs.mkdirSync(at(box, 'verify'), { recursive: true });
  assert.equal(verify(box, 'status').code, 1, 'an empty ledger has nothing that holds');

  const full = project();
  const state = (name) => {
    const result = verify(full, 'status');
    assert.match(result.out, new RegExp(`^${name} +order-money`, 'm'), `${name}: ${result.out}`);
    return result.code;
  };
  assert.equal(state('holds'), 0);
  fs.appendFileSync(at(full, 'verify', 'check.mjs'), '\n// a later edit\n');
  assert.equal(state('stale'), 1);
  assert.equal(verify(full, 'run').code, 0);
  assert.equal(verify(full, 'sync', 'order-money', '--note', 'read the edit, it only adds a comment').code, 0);
  assert.equal(state('holds'), 0);
  fs.rmSync(at(full, 'verify', 'red', 'order-money.txt'));
  assert.equal(state('unproven'), 1);
  write(at(full, 'verify', 'red', 'order-money.txt'), RED);
  const ledger = at(full, 'verify', 'ledger.tsv');
  fs.writeFileSync(ledger, fs.readFileSync(ledger, 'utf8').replace('node verify/check.mjs', 'node -e "process.exit(3)"'));
  assert.equal(verify(full, 'run').code, 1);
  assert.equal(state('broken'), 1);
  assert.equal(verify(full, 'retire', 'order-money', '--why', 'orders moved to another service').code, 0);
  assert.equal(verify(full, 'waive', 'verify/check.mjs', '--why', 'a check file has no property of its own that a person can state').code, 0);
  assert.match(verify(full, 'status').out, /^waived/m);
  assert.equal(verify(full, 'status').code, 0, 'a ledger with only a waiver has nothing that needs work');

  const added = project({ run: false });
  const unchecked = verify(added, 'status');
  assert.match(unchecked.out, /^unchecked +order-money/m, unchecked.out);
  assert.equal(unchecked.code, 1, 'a row that never ran needs work');
  added.cleanup();
  full.cleanup();
  box.cleanup();
});

test('a row is stale by the bytes of the code it covers and by nothing else: touching a file or rewriting it the same leaves it alone, and undoing an edit restores it', () => {
  const box = project();
  const file = at(box, 'verify', 'check.mjs');
  const original = fs.readFileSync(file);
  const holds = () => assert.match(verify(box, 'status').out, /^holds +order-money/m);
  holds();
  const later = new Date(Date.now() + 3600 * 1000);
  fs.utimesSync(file, later, later);
  holds();
  fs.writeFileSync(file, original);
  holds();
  fs.appendFileSync(file, '\n// an edit\n');
  assert.match(verify(box, 'status').out, /^stale +order-money/m);
  fs.writeFileSync(file, original);
  holds();
  box.cleanup();
});

test('the ledger is written back as it was read: a row whose text holds a quote, an apostrophe, a pipe or a leading dash is the same after every command that writes', () => {
  const box = project({ run: false });
  const property = `- "Refunded" never exceeds paid | it's the rule; a=b`;
  const amended = verify(box, 'amend', 'order-money', '--property=' + property, '--evidence', 'the wording is made to be awkward, commit abc1234');
  assert.equal(amended.code, 0, amended.err);
  assert.equal(verify(box, 'run').code, 0);
  assert.equal(verify(box, 'sync', 'order-money', '--note', NOTE).code, 0);
  const ledger = () => fs.readFileSync(at(box, 'verify', 'ledger.tsv'), 'utf8');
  const first = ledger();
  assert.equal(verify(box, 'sync', 'order-money', '--note', NOTE).code, 0);
  assert.equal(ledger(), first, 'writing again changes nothing');
  assert.match(verify(box, 'status').out, /never exceeds paid \| it's the rule; a=b/, 'the text is shown as it was written');
  box.cleanup();
});
