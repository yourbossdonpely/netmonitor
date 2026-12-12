import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { cli, ROOT, sandbox } from './helpers.mjs';

// What the property checker asks of a model beyond "does the code agree with it": the values tried, how a refusal fails, and what a step pins.
// Issue 26 and the mutation test at plainreckoner.com found that the example of 0.1.4 passed with seven planted defects in place. These tests
// keep each of those seven shapes failing, and keep the number of defects the old and the new checker catch next to each other.
const CHECKER = path.join(ROOT, 'skills', '100x', 'assets', 'property-checker.mjs');
// The checker as 0.1.4 shipped it, byte for byte (git show v0.1.4:skills/100x/assets/property-checker.mjs). It stays as it was.
// It is text that the tests feed to the engine, not code of this project, so its name ends in .txt: a verbatim copy of released code
// repeats the whole engine and every finding in it, and SonarCloud read it as new code of this pull request (351 duplicated lines, 311 of them here).
const FROZEN = path.join(ROOT, 'test', 'fixtures', 'property-checker-0.1.4.mjs.txt');

const NEW = fs.readFileSync(CHECKER, 'utf8');
const OLD = fs.readFileSync(FROZEN, 'utf8');
const ENGINE_LINE = '// ---- ENGINE.';
const swap = (source, from, to) => {
  assert.ok(source.includes(from), 'the text to change is in the checker: ' + from);
  return source.replace(from, () => to);
};
// A limit that the person running the tests has exported must not reach a test that did not ask for it: MAX_OFF_MODEL=10 in a shell would stop
// the default case at 10 states where it says 2000. Each test names the settings it needs.
const SETTINGS = ['MAX_STATES', 'MAX_DEPTH', 'MAX_OFF_MODEL', 'PROGRESS_SECONDS'];
const cleanEnv = (env = {}) => {
  const copy = { ...process.env };
  for (const name of ['NODE_TEST_CONTEXT', ...SETTINGS]) delete copy[name];
  return { ...copy, ...env };
};
function run(box, name, source, { args = [], env = {} } = {}) {
  const file = path.join(box.dir, name + '.mjs');
  fs.writeFileSync(file, source);
  return spawnSync(process.execPath, [file, ...args], { encoding: 'utf8', env: cleanEnv(env) });
}
const failing = (result) => result.stdout.split('\n').filter((line) => line.startsWith('FAIL')).map((line) => line.split('.')[0].replace(/^FAIL {2}/, ''));
const lineOf = (result, name) => result.stdout.split('\n').find((line) => line.startsWith('FAIL  ' + name + '.') || line.startsWith('pass  ' + name + '.')) ?? '';

const GUARD = "  if (!Number.isInteger(amount) || amount < 1) throw new Error('the amount must be a positive whole number');\n";
const WITHOUT_WHOLE = "  if (amount < 1) throw new Error('the amount must be a positive whole number');\n";
const CLOSED = "if (state.status !== 'open') throw new Error('the order is not open');";
const CLOSED_NOOP = "if (state.status !== 'open') return state;";
const STATUS = "status: paid === state.total ? 'paid' : 'open'";
const STATUS_CANCELS = "status: paid === state.total ? 'paid' : 'cancelled'";
const PARAMS = 'params: () => [-1, 0, 0.5, 1, 1.5, 2, 3, 4],';
const STATUS_CLAUSE = "        (before, after) => after.status === (after.paid === after.total ? 'paid' : 'open') || 'the order is paid exactly when nothing is owed',\n";

test('the frozen 0.1.4 checker is the file that shipped, and it says no engine version', () => {
  const box = sandbox();
  assert.equal(crypto.createHash('sha256').update(fs.readFileSync(FROZEN)).digest('hex'), '9516b0e4aec2a4c2deda55c49b5d1a19c5d47502ea039d0799a155a3e11a6210', 'the fixture is frozen: it is the old file, and an edit to it would change the old number below');
  const old = run(box, 'old', OLD, { args: ['--json'] });
  assert.equal(old.status, 0, old.stdout);
  assert.equal(JSON.parse(old.stdout).engine, undefined, 'engines before this one carry no version');
  assert.equal(JSON.parse(run(box, 'new', NEW, { args: ['--json'] }).stdout).engine, 2);
  box.cleanup();
});

test('issue 26: deleting the whole-number test of pay passes the checker of 0.1.4 and fails the one that ships now, naming pay(1.5)', () => {
  const box = sandbox();
  const before = run(box, 'old-defect', swap(OLD, GUARD, WITHOUT_WHOLE));
  assert.equal(before.status, 0, 'this is the defect of the issue: nobody tried 1.5, so nothing noticed\n' + before.stdout);
  const after = run(box, 'new-defect', swap(NEW, GUARD, WITHOUT_WHOLE));
  assert.equal(after.status, 1, after.stdout);
  assert.deepEqual(failing(after), ['guard:pay']);
  assert.match(lineOf(after, 'guard:pay'), /^FAIL {2}guard:pay\. the model forbids pay\(1\.5\) but the implementation accepted it and changed the state to \{.*"paid":1\.5/);
  assert.match(after.stdout, /Steps: pay\(1\.5\)\./);
  box.cleanup();
});

test('issue 26 the literal way: with the whole guard line deleted the run ends at once with the value that got through, because a missing guard cannot open an endless search', () => {
  const box = sandbox();
  const started = Date.now();
  const gone = run(box, 'new-gone', swap(NEW, GUARD, ''));
  assert.equal(gone.status, 1, gone.stdout);
  assert.match(lineOf(gone, 'guard:pay'), /^FAIL {2}guard:pay\. the model forbids pay\(-1\) but the implementation accepted it and changed the state to \{.*"paid":-1/);
  assert.match(gone.stdout, /^BOUNDED\. The exploration stopped after following 2000 states that exist only because the code accepted a step the model forbids \(MAX_OFF_MODEL\)\. A pass means nothing was found/m);
  const states = Number(/^Model .*?\. (\d+) states/.exec(gone.stdout)[1]);
  assert.ok(states < 3000, 'it did not run on to the 200000 state limit, which took minutes: ' + states + ' states, ' + (Date.now() - started) + ' ms');
  assert.ok(!failing(gone).includes('values:pay'), 'states the code opened by accepting a forbidden step add no value to what the model was tried with');
  assert.equal(JSON.parse(run(box, 'new-gone-json', swap(NEW, GUARD, ''), { args: ['--json'] }).stdout).stoppedBy.join(), 'off-model', '--json says which limit ended the search');
  const few = run(box, 'new-gone-few', swap(NEW, GUARD, ''), { env: { MAX_OFF_MODEL: '10' } });
  assert.match(few.stdout, /after following 10 states/, 'MAX_OFF_MODEL sets how many are followed');
  assert.ok(Number(/^Model .*?\. (\d+) states/.exec(few.stdout)[1]) < 100);
  assert.equal(JSON.parse(run(box, 'example-json', NEW, { args: ['--json'] }).stdout).stoppedBy.length, 0, 'a search that ends by itself names no limit');
  box.cleanup();
});

test('a long run says on stderr that it is still going, and the answer on stdout is the same with or without those lines', () => {
  const box = sandbox();
  const source = swap(NEW, GUARD, '');
  const talking = run(box, 'talks', source, { env: { PROGRESS_SECONDS: '0.01' } });
  assert.match(talking.stderr, /^still going after \d+ s: visited \d+ of the \d+ states found so far, \d+ transitions$/m);
  const silent = run(box, 'silent', source, { env: { PROGRESS_SECONDS: '0' } });
  assert.equal(silent.stderr, '', 'PROGRESS_SECONDS=0 turns the lines off');
  assert.equal(talking.stdout, silent.stdout);
  assert.equal(run(box, 'example', NEW, { env: { PROGRESS_SECONDS: '0' } }).stderr, '');
  box.cleanup();
});

test('a refusal that quietly hands the state back fails under refuses throw, and keeps passing for a model that says nothing', () => {
  const box = sandbox();
  const noop = swap(NEW, CLOSED, CLOSED_NOOP);
  const strict = run(box, 'noop', noop);
  assert.equal(strict.status, 1, strict.stdout);
  assert.deepEqual(failing(strict), ['guard:pay']);
  assert.match(lineOf(strict, 'guard:pay'), /the model forbids pay\(-?\d(?:\.\d)?\) and expects an error, but the implementation returned the state unchanged/);
  assert.match(strict.stdout, /pass {2}guard:ship\. \d+ enabled and refused cases agree with the implementation, every refusal an error, exhaustive/);

  assert.equal(run(box, 'noop-either', swap(noop, "  refuses: 'throw',\n", '')).status, 0, 'a model that does not say how a refusal fails accepts either, as before');
  assert.equal(run(box, 'noop-old', swap(OLD, CLOSED, CLOSED_NOOP)).status, 0, 'and so did the checker of 0.1.4, which is how four of the seven passed');
  assert.equal(run(box, 'noop-step', swap(noop, '      apply: pay,\n', "      apply: pay,\n      refuses: 'either',\n")).status, 0, 'a step can say either for itself');
  box.cleanup();
});

test('refuses unchanged fails an implementation that raises, and a bad refuses value stops the run with a sentence', () => {
  const box = sandbox();
  const unchanged = run(box, 'unchanged', swap(NEW, "refuses: 'throw',", "refuses: 'unchanged',"));
  assert.equal(unchanged.status, 1, unchanged.stdout);
  assert.match(lineOf(unchanged, 'guard:pay'), /expects the state back as it was, but the implementation raised an error/);
  const bad = run(box, 'bad-refuses', swap(NEW, "refuses: 'throw',", "refuses: 'raise',"));
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /^The model cannot be read\.\n {2}refuses on the model is 'throw', 'unchanged' or 'either', and it is "raise"/);
  box.cleanup();
});

test('a part payment that cancels the order fails post:pay in the new example and passes in the 0.1.4 one', () => {
  const box = sandbox();
  assert.equal(run(box, 'status-old', swap(OLD, STATUS, STATUS_CANCELS)).status, 0, 'no postcondition of 0.1.4 named the status of pay');
  const red = run(box, 'status-new', swap(NEW, STATUS, STATUS_CANCELS));
  assert.equal(red.status, 1, red.stdout);
  assert.deepEqual(failing(red), ['post:pay'], 'one failure for one cause: the field is not asked about again when its value was already rejected');
  assert.match(lineOf(red, 'post:pay'), /^FAIL {2}post:pay\. the order is paid exactly when nothing is owed/);
  box.cleanup();
});

test('values:pay names the kinds of value a list leaves out, and a reasoned leavesOut settles it and is printed', () => {
  const box = sandbox();
  const short = run(box, 'values-short', swap(NEW, PARAMS, 'params: () => [1, 2, 3, 4],'));
  assert.equal(short.status, 1, short.stdout);
  assert.deepEqual(failing(short), ['values:pay']);
  assert.match(lineOf(short, 'values:pay'), /pay was tried with \[1,2,3,4\] and the list is missing zero, a negative, a fraction and a value below 1, the least the model allows\. A guard against a value nobody tried is never checked/);
  const fraction = run(box, 'values-fraction', swap(NEW, PARAMS, 'params: () => [-1, 0, 1, 2, 3, 4],'));
  assert.match(lineOf(fraction, 'values:pay'), /the list is missing a fraction\./);
  const past = run(box, 'values-past', swap(NEW, PARAMS, 'params: () => [-1, 0, 0.5, 1, 1.5, 2, 3],'));
  assert.match(lineOf(past, 'values:pay'), /the list is missing a value above 3, the most the model allows/);

  const reason = 'amounts come from a menu of whole numbers, so zero and fractions cannot arrive';
  const left = run(box, 'values-left', swap(NEW, PARAMS, `params: () => [1, 2, 3, 4], leavesOut: '${reason}',`), { args: ['--json'] });
  assert.equal(left.status, 0, left.stdout);
  const json = JSON.parse(left.stdout);
  assert.match(json.checks.find((check) => check.name === 'values:pay').detail, /^tried \[1,2,3,4\]\. Some kinds of value are left out on purpose: amounts come from a menu/, 'the note starts with the values that were tried, then says what was left out');
  assert.ok(json.assumptions.includes('pay is not tried with every kind of value: ' + reason), 'the reason is printed with the assumptions');
  box.cleanup();
});

test('pinned:pay names a field that nothing pins and a value that would pass, and each reasoned way out settles it', () => {
  const box = sandbox();
  const loose = swap(NEW, STATUS_CLAUSE, '');
  const red = run(box, 'pinned-missing', loose);
  assert.equal(red.status, 1, red.stdout);
  assert.deepEqual(failing(red), ['pinned:pay']);
  assert.match(lineOf(red, 'pinned:pay'), /^FAIL {2}pinned:pay\. nothing says what status is after pay: after pay\(\d\) status is "\w+" and "\w+" would pass too\. Add a postcondition clause for it, name the field under free with the reason, or write pinned on the step/);
  assert.match(red.stdout, /Steps: pay\(\d\)\./);

  const free = run(box, 'pinned-free', swap(loose, PARAMS, `${PARAMS} free: { status: 'the invariants judge the status, and this step only moves money' },`));
  assert.equal(free.status, 0, free.stdout);
  assert.match(free.stdout, /assumes pay may set status to anything the invariants allow: the invariants judge the status/);
  assert.match(lineOf(free, 'pinned:pay'), /^pass {2}pinned:pay\. paid pinned/);

  const step = run(box, 'pinned-step', swap(loose, PARAMS, `${PARAMS} pinned: 'this step only builds the input that the invariants judge',`));
  assert.equal(step.status, 0, step.stdout);
  assert.match(step.stdout, /assumes pay is not asked which fields it pins: this step only builds the input/);

  const whole = run(box, 'pinned-model', swap(loose, "  refuses: 'throw',\n", "  refuses: 'throw',\n  pinned: 'every step here is judged by the invariants and the liveness lines alone',\n"));
  assert.equal(whole.status, 0, whole.stdout);
  assert.match(whole.stdout, /assumes the model is not asked which fields its steps pin: every step here is judged/);
  assert.match(lineOf(whole, 'pinned:refund'), /left out on purpose/);
  box.cleanup();
});

test('an opt-out with no reason is refused with a sentence that asks for one, and nothing is explored', () => {
  const box = sandbox();
  const cases = [
    ['leaves', swap(NEW, PARAMS, 'params: () => [1, 2, 3, 4], leavesOut: true,'), /the step pay: leavesOut takes a sentence that says why the values are left out/],
    ['pinned', swap(NEW, PARAMS, `${PARAMS} pinned: true,`), /the step pay: pinned takes a sentence that says why the changed fields are not asked about/],
    ['model', swap(NEW, "  refuses: 'throw',\n", "  refuses: 'throw',\n  pinned: false,\n"), /pinned on the model takes a sentence/],
    ['short', swap(NEW, PARAMS, `${PARAMS} pinned: 'skip it',`), /the step pay: pinned takes a sentence/],
    ['free', swap(NEW, PARAMS, `${PARAMS} free: { status: 'x' },`), /the step pay: free is \{ field: 'why' \}, a sentence for each field/],
  ];
  for (const [name, source, message] of cases) {
    const result = run(box, 'bare-' + name, source);
    assert.equal(result.status, 2, name + '\n' + result.stdout + result.stderr);
    assert.match(result.stderr, message, name);
    assert.equal(result.stdout, '', name + ': nothing was explored, so nothing was said about the model');
  }
  box.cleanup();
});

test('a model with every opt-out given a reason exits 0 and prints each reason, so nothing is left out unseen', () => {
  const box = sandbox();
  let source = swap(NEW, PARAMS, `params: () => [1, 2, 3, 4], leavesOut: 'the amounts arrive from a fixed menu of whole numbers',`);
  source = swap(source, "  refuses: 'throw',\n", "  refuses: 'throw',\n  pinned: 'the invariants and the liveness lines judge every step of this order',\n");
  const result = run(box, 'every-opt-out', source, { args: ['--json'] });
  assert.equal(result.status, 0, result.stdout);
  const json = JSON.parse(result.stdout);
  assert.ok(json.checks.every((check) => check.ok));
  assert.ok(json.assumptions.some((line) => line.includes('the amounts arrive from a fixed menu')));
  assert.ok(json.assumptions.some((line) => line.includes('the invariants and the liveness lines judge every step')));
  box.cleanup();
});

test('MAX_PINS says how many transitions of a step the pinned check asks about, and the result says when it asked about fewer than all', () => {
  const box = sandbox();
  const result = run(box, 'few', NEW, { args: ['--json'], env: { MAX_PINS: '1' } });
  assert.equal(result.status, 0, result.stdout);
  assert.match(JSON.parse(result.stdout).checks.find((check) => check.name === 'pinned:pay').detail, /pinned on 1 of \d+ transitions/);
  box.cleanup();
});

// ---- Small models of their own. The header of the checker holds the limits, the model is the text below, and the engine is the one that ships. ----
const HEADER = NEW.slice(0, NEW.indexOf('// ---- The implementation under test'));
const ENGINE = NEW.slice(NEW.indexOf(ENGINE_LINE));
const tiny = (modelText) => `${HEADER}${modelText}\n${ENGINE}`;
const BUMP = (extra = '', invariants = '') => `
const refuse = (message) => { throw new Error(message); };
const model = {
  name: 'bump',
  init: () => ({ level: 1 }),
  terminal: () => true,
  actions: [
    { name: 'bump', pre: (s) => s.level === 1, apply: (s) => (s.level === 1 ? { ...s, level: 2 } : refuse('only level 1')), post: (before, after) => after.level > before.level || 'level goes up' },${extra}
  ],
  invariants: [${invariants}],
};`;
const BOUND = "{ name: 'level-is-one-or-two', holds: (s) => s.level === 1 || s.level === 2 || 'the level left 1 to 2' }";
const FIELDS = (count) => {
  const names = 'abcdefgh'.slice(0, count).split('');
  return `
const model = {
  name: 'fields',
  init: () => ({ ${names.map((name) => `${name}: 0`).join(', ')} }),
  terminal: () => true,
  actions: [{ name: 'all', pre: (s) => s.a === 0, apply: () => ({ ${names.map((name) => `${name}: 1`).join(', ')} }) }],
  invariants: [],
};`;
};

// The search itself. WALK goes from 0 to 3 by steps of one or two, so two paths meet at 2 and at 3, and the numbers in the tests below can be counted by hand.
const WALK = (invariants = '') => `
const refuse = (message) => { throw new Error(message); };
const model = {
  name: 'walk',
  init: () => ({ n: 0 }),
  terminal: (s) => s.n === 3,
  actions: [
    { name: 'one', pre: (s) => s.n + 1 <= 3, apply: (s) => (s.n + 1 <= 3 ? { n: s.n + 1 } : refuse('too far')), post: (before, after) => after.n === before.n + 1 || 'n goes up by one' },
    { name: 'two', pre: (s) => s.n + 2 <= 3, apply: (s) => (s.n + 2 <= 3 ? { n: s.n + 2 } : refuse('too far')), post: (before, after) => after.n === before.n + 2 || 'n goes up by two' },
  ],
  invariants: [${invariants}],
};`;
const SHORT_OF_THREE = "{ name: 'short-of-three', holds: (s) => s.n < 3 || 'n reached 3' }";
// WALK with a jump the model forbids everywhere and the code accepts, to three values. Each state it makes is a new one, and so are those it makes in turn.
const OFF = `
const refuse = (message) => { throw new Error(message); };
const model = {
  name: 'off',
  init: () => ({ n: 0 }),
  terminal: (s) => s.n === 3,
  actions: [
    { name: 'jump', optional: true, params: () => [5, 7, 9], leavesOut: 'the model only has these three values', pre: () => false, apply: (s, by) => ({ n: s.n + by }) },
    { name: 'step', pre: (s) => s.n < 3, apply: (s) => (s.n < 3 ? { n: s.n + 1 } : refuse('full')), post: (before, after) => after.n === before.n + 1 || 'one more' },
  ],
  invariants: [],
};`;
// GATE has one step, go, that the model allows from n = 0 only and with 1 or 2. What apply does is the part that changes from test to test.
const GATE = ({ apply, step = '', invariants = '', terminal = '() => true' }) => `
const refuse = (message) => { throw new Error(message); };
const model = {
  name: 'gate',
  init: () => ({ n: 0 }),
  terminal: ${terminal},
  actions: [
    { name: 'go', params: () => [1, 2], leavesOut: 'the model only has these two values', pre: (s, by) => s.n === 0 && by <= 2, apply: ${apply}, post: (before, after, by) => after.n === before.n + by || 'n goes up by the value',${step} },
  ],
  invariants: [${invariants}],
};`;
const CAPPED = '(s, by) => ({ n: Math.min(s.n + by, 3) })';

test('the search counts a state once however many paths reach it, stops at each limit and says which, and shows the first path it found to a failure', () => {
  const box = sandbox();
  const walk = (env = {}, invariants = '') => run(box, 'walk', tiny(WALK(invariants)), { args: ['--json'], env });
  const whole = JSON.parse(walk().stdout);
  assert.deepEqual([whole.states, whole.transitions, whole.depth, whole.exhaustive, whole.stoppedBy], [4, 5, 2, true, []], 'four states and five steps between them: a state that two paths reach is one state, and the farthest is two steps from the start');
  const detail = (json, name) => json.checks.find((check) => check.name === name).detail;
  assert.equal(detail(whole, 'guard:one'), '4 enabled and refused cases agree with the implementation, exhaustive', 'three states allow one and a fourth refuses it');
  assert.equal(detail(whole, 'guard:two'), '4 enabled and refused cases agree with the implementation, exhaustive', 'two states allow two and two refuse it');
  assert.equal(detail(whole, 'post:one'), '3 transitions checked, exhaustive');
  assert.equal(detail(whole, 'post:two'), '2 transitions checked, exhaustive');

  const text = (env) => run(box, 'walk-text', tiny(WALK()), { env }).stdout;
  const shallow = JSON.parse(walk({ MAX_DEPTH: '1' }).stdout);
  assert.deepEqual([shallow.states, shallow.transitions, shallow.depth, shallow.exhaustive, shallow.stoppedBy], [3, 2, 1, false, ['depth']], 'the start is at depth 0 and is expanded, the two states one step from it are at depth 1 and are not');
  assert.match(text({ MAX_DEPTH: '1' }), /^BOUNDED\. The exploration stopped at 200000 states or depth 1\. A pass means/m);
  const small = JSON.parse(walk({ MAX_STATES: '2' }).stdout);
  assert.deepEqual([small.states, small.transitions, small.exhaustive, small.stoppedBy], [2, 4, false, ['states']], 'a state past the limit is not kept, and the step that found it still counts');
  assert.match(text({ MAX_STATES: '2' }), /^BOUNDED\. The exploration stopped at 2 states\. A pass means/m);
  assert.match(text({}), /^Model walk\. 4 states, 5 transitions, deepest path 2\.\nExhaustive\. Every reachable state was visited/m);

  const caught = run(box, 'walk-fail', tiny(WALK(SHORT_OF_THREE)));
  assert.equal(caught.status, 1, caught.stdout);
  assert.equal(lineOf(caught, 'inv:short-of-three'), 'FAIL  inv:short-of-three. n reached 3. Steps: one, two.', 'three is reached by one, two and by one, one, one, and the first found is the shorter, in the order the steps were taken');
  box.cleanup();
});

test('a step the model forbids and the code accepts opens states of its own, and the search follows MAX_OFF_MODEL of them and no more, however many there are', () => {
  const box = sandbox();
  const off = (max) => JSON.parse(run(box, 'off', tiny(OFF), { args: ['--json'], env: { MAX_OFF_MODEL: String(max) } }).stdout);
  const two = off(2);
  assert.deepEqual([two.states, two.transitions, two.stoppedBy], [6, 21, ['off-model']], 'four states of the model and two that exist only because of the jump; the third is not followed. Every state is jumped from three times');
  const three = off(3);
  assert.deepEqual([three.states, three.stoppedBy], [7, ['off-model']], 'one more is followed when the limit is one more');
  assert.equal(JSON.parse(run(box, 'off-states', tiny(OFF), { args: ['--json'], env: { MAX_OFF_MODEL: '2', MAX_STATES: '5' } }).stdout).stoppedBy.join(), 'off-model,states', 'both limits can end one search, and both are named');
  box.cleanup();
});

test('a step the model allows and the code refuses, a refusal that is not checked on purpose, and a state that only a forbidden step reaches, are each said in words', () => {
  const box = sandbox();
  const gate = (options) => run(box, 'gate', tiny(GATE(options)));
  const refused = gate({ apply: "(s, by) => (s.n === 0 && by === 1 ? { n: 1 } : refuse('two is not here yet'))" });
  assert.equal(refused.status, 1, refused.stdout);
  assert.deepEqual(failing(refused), ['guard:go']);
  assert.equal(lineOf(refused, 'guard:go'), 'FAIL  guard:go. the model allows go(2) but the implementation refused it: two is not here yet. Steps: go(2).');

  const accepts = gate({ apply: CAPPED });
  assert.deepEqual(failing(accepts), ['guard:go']);
  assert.match(lineOf(accepts, 'guard:go'), /^FAIL {2}guard:go\. the model forbids go\(1\) but the implementation accepted it and changed the state to \{"n":2\} \(and 3 more\)\. Steps: go\(1\), go\(1\)\.$/, 'a forbidden step is accepted four times, from the two states one step from the start');
  const unchecked = gate({ apply: CAPPED, step: " refuses: false," });
  assert.equal(unchecked.status, 0, unchecked.stdout);
  assert.match(unchecked.stdout, /^ {2}assumes go is not checked for refusing what pre forbids$/m, 'an opt-out is printed with the assumptions');
  assert.match(lineOf(unchecked, 'guard:go'), /^pass {2}guard:go\. 2 enabled and refused cases agree with the implementation, exhaustive$/, 'only what the model allows is run, and each run is counted');
  assert.doesNotMatch(accepts.stdout, /assumes go is not checked/);

  // The state that the forbidden step makes is judged too, and a path to it shows the step with a ! in front.
  const judged = gate({ apply: CAPPED, invariants: "{ name: 'below-three', holds: (s) => s.n < 3 || 'n reached 3' }" });
  assert.equal(lineOf(judged, 'inv:below-three'), 'FAIL  inv:below-three. n reached 3. Steps: go(1), !go(2).');
  box.cleanup();
});

test('a refusal that hands the state back is counted with the ones that raise, and the count is in the answer', () => {
  const box = sandbox();
  const count = (apply) => JSON.parse(run(box, 'count', tiny(GATE({ apply })), { args: ['--json'] }).stdout).checks.find((check) => check.name === 'guard:go').detail;
  const WHEN = 's.n === 0 && by <= 2 ? { n: s.n + by } : ';
  // go is allowed twice, from the start. The two states after it forbid both values, so there are four refusals, and six cases in all.
  assert.equal(count(`(s, by) => (${WHEN}refuse('no'))`), '6 enabled and refused cases agree with the implementation, exhaustive', 'a refusal that raises is one case');
  assert.equal(count(`(s, by) => (${WHEN}s)`), '6 enabled and refused cases agree with the implementation, exhaustive', 'a refusal that gives the state back as it was is one case too');
  box.cleanup();
});

test('a model with no terminal calls a state with no step a deadlock, and one that names its stopping points is not told so', () => {
  const box = sandbox();
  const apply = "(s, by) => (s.n === 0 && by <= 2 ? { n: s.n + by } : refuse('no'))";
  const unnamed = run(box, 'unnamed', swap(tiny(GATE({ apply })), '  terminal: () => true,\n', ''));
  assert.equal(unnamed.status, 1, unnamed.stdout);
  assert.deepEqual(failing(unnamed), ['deadlock']);
  assert.equal(lineOf(unnamed, 'deadlock'), 'FAIL  deadlock. no step is possible and the model does not call this a stopping point (and 1 more). Steps: go(1).', 'with nothing said, no state is a stopping point: both states after go are dead ends');
  const named = run(box, 'named', tiny(GATE({ apply })));
  assert.equal(named.status, 0, named.stdout);
  assert.match(lineOf(named, 'deadlock'), /^pass {2}deadlock\. every state has a step or is a stopping point, exhaustive$/);
  box.cleanup();
});

// LATE has a step, finish, that the model allows at one state only: 3, which is three steps from the start. At 9 nothing reaches it.
const LATE = (at) => `
const refuse = (message) => { throw new Error(message); };
const model = {
  name: 'late',
  init: () => ({ n: 0 }),
  terminal: (s) => s.n >= 3,
  actions: [
    { name: 'up', pre: (s) => s.n < 3, apply: (s) => (s.n < 3 ? { n: s.n + 1 } : refuse('top')), post: (before, after) => after.n === before.n + 1 || 'one more' },
    { name: 'finish', pre: (s) => s.n === ${at}, apply: (s) => (s.n === ${at} ? { n: s.n + 10 } : refuse('not here')), post: (before, after) => after.n === before.n + 10 || 'ten more' },
  ],
  invariants: [],
};`;

test('a step that was not reached in a bounded search is not called impossible, since it may only be unexplored, and in an exhaustive one it is', () => {
  const box = sandbox();
  const late = (at, env = {}) => run(box, 'late', tiny(LATE(at)), { env });
  const bounded = late(3, { MAX_STATES: '3' });
  assert.equal(bounded.status, 0, bounded.stdout);
  assert.deepEqual(failing(bounded), [], 'the search stopped at three states and never saw state 3, where finish is allowed');
  assert.equal(lineOf(bounded, 'coverage'), 'pass  coverage. 1 of 2 steps reached so far. Not decided on a bounded search');
  assert.equal(lineOf(late(3), 'coverage'), 'pass  coverage. every step was possible somewhere, 2 of 2', 'the same model searched in full reaches it');
  const never = late(9);
  assert.equal(never.status, 1, never.stdout);
  assert.equal(lineOf(never, 'coverage'), 'FAIL  coverage. these steps were never possible in any reachable state: finish. Check the model, or mark one optional.', 'and a step that no reachable state allows is named when every state was visited');
  assert.equal(lineOf(late(9, { MAX_STATES: '3' }), 'coverage'), 'pass  coverage. 1 of 2 steps reached so far. Not decided on a bounded search', 'but not in a search that was cut short');
  box.cleanup();
});

test('values and pinned ask about the states of the model, and not about the ones that only a forbidden step reaches', () => {
  const box = sandbox();
  // The model allows pay of 1 to 3 while less than 6 is paid. The code also takes 200, which the model forbids, and that opens a state the model cannot reach.
  // There the list of values is another one (zero, a negative, a fraction), and reset is allowed and sets a field that its postcondition leaves open.
  const stray = run(box, 'stray', tiny(`
const refuse = (message) => { throw new Error(message); };
const model = {
  name: 'stray',
  init: () => ({ paid: 0, note: '' }),
  terminal: () => true,
  actions: [
    { name: 'pay', params: (s) => (s.paid >= 100 ? [-1, 0, 0.5, 4, 200] : [1, 2, 3, 200]), pre: (s, by) => s.paid < 6 && by >= 1 && by <= 3, apply: (s, by) => (by === 200 ? { ...s, paid: 200 } : s.paid < 6 && by >= 1 && by <= 3 ? { ...s, paid: s.paid + by } : refuse('no')), post: (before, after, by) => after.paid === before.paid + by || 'paid goes up by the amount' },
    { name: 'reset', pre: (s) => s.paid >= 100, apply: (s) => (s.paid >= 100 ? { paid: 0, note: 'reset' } : refuse('nothing to reset')), post: (before, after) => after.paid === 0 || 'paid is back to zero' },
  ],
  invariants: [],
};`), { args: ['--json'] });
  const json = JSON.parse(stray.stdout);
  assert.deepEqual(json.checks.filter((check) => !check.ok).map((check) => check.name), ['guard:pay', 'values:pay'], 'the forbidden 200 is found, and the values the model tried are still short of zero, a negative and a fraction');
  const detail = (name) => json.checks.find((check) => check.name === name).detail;
  assert.match(detail('values:pay'), /^pay was tried with \[1,2,3,200\] and the list is missing zero, a negative, a fraction/);
  assert.match(detail('pinned:pay'), /^paid pinned\. Each was asked against up to \d+ other values, a sample and not a proof/);
  assert.equal(detail('pinned:reset'), 'the step never ran, so no field was asked about', 'reset runs only in a state that the model cannot reach');
  box.cleanup();
});

test('liveness follows a step back to the first state, and says where a run that cannot reach its goal gets stuck', () => {
  const box = sandbox();
  const loop = run(box, 'loop', tiny(`
const model = {
  name: 'loop',
  init: () => ({ n: 0 }),
  terminal: () => true,
  actions: [{ name: 'flip', pre: () => true, apply: (s) => ({ n: 1 - s.n }), post: (before, after) => after.n === 1 - before.n || 'n flips' }],
  invariants: [],
  liveness: [{ name: 'reaches-two', from: () => true, to: (s) => s.n === 2 }],
};`));
  assert.equal(loop.status, 1, loop.stdout);
  assert.deepEqual(failing(loop), ['live:reaches-two']);
  assert.equal(lineOf(loop, 'live:reaches-two'), 'FAIL  live:reaches-two. from {"n":0} the run can stay away from to forever. It gets stuck at {"n":0}.', 'the two states are one loop, so the run is stuck from the start, and not only at the second');
  box.cleanup();
});

test('liveness follows a step that the code accepts against the model, so it can lead a run to a state it cannot leave, or back to a state it was in', () => {
  const box = sandbox();
  const model = (name, apply, extra = '') => `
const refuse = (message) => { throw new Error(message); };
const model = {
  name: '${name}',
  init: () => ({ n: 0 }),
  terminal: (s) => s.n === 2 || s.n === 3,
  actions: [
    { name: 'go', pre: (s) => s.n === 0, apply: ${apply}, post: (before, after) => after.n > before.n || 'n goes up' },${extra}
  ],
  invariants: [],
  liveness: [{ name: 'reaches-two', from: (s) => s.n === 0, to: (s) => s.n === 2 }],
};`;
  // The model lets go run at 0 only. At 1 the code takes it anyway, to 3, where nothing leaves. The way to 2 is another step, done, which the model allows at 1.
  const leak = run(box, 'leak', tiny(model('leak', "(s) => (s.n === 0 ? { n: 1 } : s.n === 1 ? { n: 3 } : refuse('no'))", "\n    { name: 'done', pre: (s) => s.n === 1, apply: (s) => (s.n === 1 ? { n: 2 } : refuse('no')), post: (before, after) => after.n === 2 || 'n is two' },")));
  assert.ok(failing(leak).includes('guard:go'), 'the forbidden go is found, and then the liveness check judges the state it makes');
  assert.equal(lineOf(leak, 'live:reaches-two'), 'FAIL  live:reaches-two. from {"n":0} the run can stay away from to forever. It gets stuck at {"n":3}. Steps: go, !go.', 'the step with a ! is the one the code takes and the model forbids; without it, done would always be there at 1');
  // At 1 the code takes go again, and lands back at 0. The start and 1 are one loop, which is stuck, and not only 1.
  const back = run(box, 'back', tiny(model('back', "(s) => (s.n === 0 ? { n: 1 } : { n: 0 })")));
  assert.ok(failing(back).includes('guard:go'));
  assert.equal(lineOf(back, 'live:reaches-two'), 'FAIL  live:reaches-two. from {"n":0} the run can stay away from to forever. It gets stuck at {"n":0}.', 'the forbidden step goes back to the first state, so the two states are a loop; with that step lost, the run would be stuck at 1');
  box.cleanup();
});

test('an apply that changes the state it was given is named, whether the model allowed the step or refused it', () => {
  const box = sandbox();
  const enabled = run(box, 'pure-enabled', tiny(GATE({ apply: "(s, by) => { if (s.n !== 0) throw new Error('not here'); s.n += by; return s; }" })));
  assert.equal(lineOf(enabled, 'pure'), 'FAIL  pure. go(1) changed the state it was given. Return a new state and leave the old one alone (and 1 more). Steps: go(1).');
  const refused = run(box, 'pure-refused', tiny(GATE({ apply: "(s, by) => { if (s.n === 0) return { n: s.n + by }; s.n = 9; throw new Error('not here'); }" })));
  assert.equal(lineOf(refused, 'pure'), 'FAIL  pure. go(1) changed the state it was given although the model refuses it. Return a new state and leave the old one alone (and 3 more). Steps: go(1), go(1).');
  assert.match(lineOf(run(box, 'pure-clean', tiny(GATE({ apply: "(s, by) => (s.n === 0 && by <= 2 ? { n: s.n + by } : refuse('no'))" }))), 'pure'), /^pass {2}pure\. no apply changed its input$/);
  box.cleanup();
});

test('a model whose states are not objects has no fields to pin, so it is explored without the pinned check', () => {
  const box = sandbox();
  const numbers = run(box, 'numbers', tiny(`
const model = {
  name: 'numbers',
  init: () => 0,
  terminal: (s) => s === 2,
  actions: [{ name: 'up', pre: (s) => s < 2, apply: (s) => { if (s >= 2) throw new Error('top'); return s + 1; }, post: (before, after) => after === before + 1 || 'one more' }],
  invariants: [],
};`), { args: ['--json'] });
  assert.equal(numbers.status, 0, numbers.stdout + numbers.stderr);
  assert.deepEqual(JSON.parse(numbers.stdout).checks.map((check) => check.name), ['guard:up', 'post:up', 'pure', 'deadlock', 'coverage'], 'a number has no fields to pin, so there is no pinned check');
  box.cleanup();
});

test('a model whose first state is a number other than zero, or some text, is explored all the same, and is not taken for an object with fields', () => {
  const box = sandbox();
  const explore = (name, source) => run(box, name, tiny(source), { args: ['--json'] });
  const five = explore('five', `
const refuse = (message) => { throw new Error(message); };
const model = {
  name: 'five',
  init: () => 5,
  terminal: (s) => s === 7,
  actions: [{ name: 'up', pre: (s) => s < 7, apply: (s) => (s < 7 ? s + 1 : refuse('top')), post: (before, after) => after === before + 1 || 'one more' }],
  invariants: [],
};`);
  const word = explore('word', `
const refuse = (message) => { throw new Error(message); };
const model = {
  name: 'word',
  init: () => 'a',
  terminal: (s) => s.length === 3,
  actions: [{ name: 'grow', pre: (s) => s.length < 3, apply: (s) => (s.length < 3 ? s + 'a' : refuse('long')), post: (before, after) => after.length === before.length + 1 || 'one longer' }],
  invariants: [],
};`);
  for (const [result, step] of [[five, 'up'], [word, 'grow']]) {
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const json = JSON.parse(result.stdout);
    assert.deepEqual([json.states, json.transitions, json.exhaustive], [3, 2, true], 'three states and the two steps between them, and not the start alone');
    assert.deepEqual(json.checks.map((check) => check.name), ['guard:' + step, 'post:' + step, 'pure', 'deadlock', 'coverage'], 'a number or a word has no fields, so there is no pinned check');
  }
  box.cleanup();
});

test('a long run says it is alive once a second and not at every look at the clock', () => {
  const box = sandbox();
  // 300 states in a row. The first step takes 1.2 s, and each of the others a little. The clock is looked at every 16 states, and 1 s must pass between two lines.
  const slow = run(box, 'slow', tiny(`
const wait = (ms) => { const until = Date.now() + ms; while (Date.now() < until) { /* busy */ } };
const model = {
  name: 'slow',
  init: () => ({ n: 0 }),
  terminal: (s) => s.n === 300,
  actions: [{ name: 'next', pre: (s) => s.n < 300, apply: (s) => { wait(s.n === 3 ? 1200 : 1.5); return s.n < 300 ? { n: s.n + 1 } : { n: s.n }; }, post: (before, after) => after.n === before.n + 1 || 'one more' }],
  invariants: [],
};`), { env: { PROGRESS_SECONDS: '1' } });
  assert.equal(slow.status, 0, slow.stdout + slow.stderr);
  const said = slow.stderr.split('\n').filter(Boolean);
  assert.match(said[0], /^still going after \d+ s: visited 16 of the 17 states found so far, 16 transitions$/, 'the first line comes at the first look at the clock after the long step');
  // The seconds printed are rounded, and a gap of one second or more stays a gap of one or more when both are rounded. A busy machine makes more
  // seconds pass, and so fewer lines, but never two lines within a second.
  const at = said.map((line) => Number(/^still going after (\d+) s/.exec(line)[1]));
  assert.ok(at.every((second, index) => index === 0 || second - at[index - 1] >= 1), 'no two lines are less than a second apart: ' + at.join(', ') + '\n' + slow.stderr);
  box.cleanup();
});

test('the pinned check says which step it is asking about and how far it has got, since it can take longer than the search', () => {
  const box = sandbox();
  // 40 transitions of one step, and a postcondition that takes 4 ms. Each is asked about with some ten other values, so the check takes about 1.6 s,
  // which is more than the 1 s between two lines. The search before it takes a fifth of that.
  const slow = run(box, 'slow-pinned', tiny(`
const wait = (ms) => { const until = Date.now() + ms; while (Date.now() < until) { /* busy */ } };
const model = {
  name: 'slow-pinned',
  init: () => ({ n: 0 }),
  terminal: (s) => s.n === 40,
  actions: [{ name: 'next', pre: (s) => s.n < 40, apply: (s) => { if (s.n >= 40) throw new Error('top'); return { n: s.n + 1 }; }, post: (before, after) => { wait(4); return after.n === before.n + 1 || 'one more'; } }],
  invariants: [],
};`), { env: { PROGRESS_SECONDS: '1' } });
  assert.equal(slow.status, 0, slow.stdout + slow.stderr);
  const asked = slow.stderr.split('\n').filter((line) => line.includes('asking which fields'));
  assert.ok(asked.length >= 1, 'a check of more than a second says it is still going:\n' + slow.stderr);
  for (const line of asked) {
    const found = /^still going after \d+ s: asking which fields next pins, (\d+) of 40 transitions$/.exec(line);
    assert.ok(found, 'the line names the step and the number of transitions: ' + line);
    assert.ok(Number(found[1]) >= 8 && Number(found[1]) <= 40 && Number(found[1]) % 8 === 0, 'the count is a multiple of eight that has been reached: ' + line);
  }
  box.cleanup();
});

test('pinned:<step> tries one up and one down for a number, lets an invariant pin a field, and says in words why it asked about nothing', () => {
  const box = sandbox();
  // The postcondition says the level goes up. The values of the field in the model are 1 and 2, and 1 is rejected. Only 3, one up from 2, shows that
  // nothing says it must be 2.
  const loose = run(box, 'bump', tiny(BUMP()));
  assert.equal(loose.status, 1, loose.stdout);
  assert.deepEqual(failing(loose), ['pinned:bump']);
  assert.match(lineOf(loose, 'pinned:bump'), /^FAIL {2}pinned:bump\. nothing says what level is after bump: after bump level is 2 and 3 would pass too\./);
  assert.match(loose.stdout, /Steps: bump\./);

  // An invariant that bounds the level says what the postcondition does not, so 3 is noticed and nothing is loose.
  const bounded = run(box, 'bump-bounded', tiny(BUMP('', BOUND)));
  assert.equal(bounded.status, 0, bounded.stdout);
  assert.match(lineOf(bounded, 'pinned:bump'), /^pass {2}pinned:bump\. level pinned\. Each was asked against up to 2 other values, a sample and not a proof$/);

  // A step that never runs has no transition to ask about, and a step that changes no field has no field to ask about.
  const quiet = run(box, 'bump-quiet', tiny(BUMP(`
    { name: 'never', optional: true, pre: () => false, apply: () => refuse('never') },
    { name: 'touch', pre: (s) => s.level === 2, apply: (s) => (s.level === 2 ? { ...s } : refuse('only level 2')) },`, BOUND)));
  assert.equal(quiet.status, 0, quiet.stdout + quiet.stderr);
  assert.equal(quiet.stderr, '', 'a step that never runs is not a crash');
  assert.match(lineOf(quiet, 'pinned:never'), /^pass {2}pinned:never\. the step never ran, so no field was asked about$/);
  assert.match(lineOf(quiet, 'pinned:touch'), /^pass {2}pinned:touch\. the step changes no field$/);

  // Every transition of a step is already rejected by its own postcondition, so the postcondition names the fault and no field is asked about again.
  const wrong = run(box, 'bump-wrong', tiny(BUMP("\n    { name: 'wrong', pre: (s) => s.level === 1, apply: (s) => (s.level === 1 ? { ...s, level: 1 } : refuse('only level 1')), post: () => 'always wrong' },", BOUND)));
  assert.deepEqual(failing(wrong), ['post:wrong']);
  assert.match(lineOf(wrong, 'pinned:wrong'), /^pass {2}pinned:wrong\. every transition was already rejected by a postcondition or an invariant, so no field was asked about$/);
  box.cleanup();
});

test('pinned:<step> lists three fields in full and counts the rest, in the singular for one', () => {
  const box = sandbox();
  const said = (count) => lineOf(run(box, 'fields-' + count, tiny(FIELDS(count))), 'pinned:all');
  assert.match(said(1), /^FAIL {2}pinned:all\. nothing says what a is after all: after all a is 1 and 0 would pass too\. Add a postcondition clause for it, /);
  assert.match(said(3), /^FAIL {2}pinned:all\. nothing says what a, b and c are after all: after all a is 1 and 0 would pass too; after all b is 1 and 0 would pass too; after all c is 1 and 0 would pass too\. Add a postcondition clause for them, /);
  assert.match(said(4), /^FAIL {2}pinned:all\. nothing says what a, b and c and 1 more field are after all: .*would pass too\. Add a postcondition clause for them, /);
  assert.doesNotMatch(said(4), /after all d is/, 'only three are shown');
  assert.match(said(6), /^FAIL {2}pinned:all\. nothing says what a, b and c and 3 more fields are after all: /);
  box.cleanup();
});

test('pinned:<step> shows every step on the way to the state where a field was found loose, and not only the last one', () => {
  const box = sandbox();
  // m stays 0 on the first step and is set to 5 from the second on, so nothing is found at the start and the field is found after one step.
  const later = run(box, 'later', tiny(`
const model = {
  name: 'later',
  init: () => ({ n: 0, m: 0 }),
  terminal: (s) => s.n === 3,
  actions: [{ name: 'inc', pre: (s) => s.n < 3, apply: (s) => { if (s.n >= 3) throw new Error('top'); return { n: s.n + 1, m: s.n >= 1 ? 5 : 0 }; }, post: (before, after) => after.n === before.n + 1 || 'n goes up by one' }],
  invariants: [],
};`));
  assert.deepEqual(failing(later), ['pinned:inc']);
  assert.equal(lineOf(later, 'pinned:inc').split('. Add a postcondition')[0], 'FAIL  pinned:inc. nothing says what m is after inc: after inc m is 5 and 0 would pass too');
  assert.match(later.stdout, /Steps: inc, inc\.$/m, 'one step to get there, and the step that set m');
  box.cleanup();
});

test('values:<step> says what it saw when the values are not numbers or none was tried, and prints the list it accepted', () => {
  const box = sandbox();
  const example = run(box, 'values-example', NEW);
  assert.match(lineOf(example, 'values:pay'), /^pass {2}values:pay\. tried \[-1,0,0\.5,1,1\.5,2,3,4\]$/);
  const names = run(box, 'values-names', tiny(`
const model = {
  name: 'names',
  init: () => ({ name: '' }),
  terminal: () => true,
  actions: [
    { name: 'rename', params: () => ['a', 'b'], pre: (s) => s.name === '', apply: (s, name) => { if (s.name !== '') throw new Error('already named'); return { name }; }, post: (before, after, name) => after.name === name || 'the name is the one given' },
    { name: 'idle', optional: true, params: () => [], pre: () => false, apply: () => { throw new Error('never'); } },
  ],
  invariants: [],
};`));
  assert.equal(names.status, 0, names.stdout);
  assert.match(lineOf(names, 'values:rename'), /^pass {2}values:rename\. tried \["a","b"\]\. They are not all numbers, so zero, a negative and a fraction are not asked for$/);
  assert.match(lineOf(names, 'values:idle'), /^pass {2}values:idle\. no value was tried$/);
  box.cleanup();
});

test('a project that copies the new engine under an old model meets the new checks, and one that keeps its copy meets nothing new', () => {
  const box = sandbox();
  const upgraded = run(box, 'upgraded', OLD.slice(0, OLD.indexOf(ENGINE_LINE)) + NEW.slice(NEW.indexOf(ENGINE_LINE)));
  assert.equal(upgraded.status, 1, upgraded.stdout);
  assert.deepEqual(failing(upgraded).sort(), ['pinned:cancel', 'pinned:pay', 'pinned:ship', 'values:pay']);
  assert.match(lineOf(upgraded, 'values:pay'), /pay was tried with \[0,1,2,3,4\] and the list is missing a negative and a fraction/);
  assert.match(lineOf(upgraded, 'pinned:pay'), /nothing says what status is after pay/);
  assert.equal(run(box, 'kept', OLD).status, 0, 'the old engine under the old model is as it was');
  box.cleanup();
});

// ---- What a pass says it is, which values count as tried, and what a model that throws gets. ----
const LEVEL = (post, invariants = '') => `
const refuse = (message) => { throw new Error(message); };
const model = {
  name: 'level',
  init: () => ({ level: 1 }),
  terminal: () => true,
  actions: [{ name: 'bump', pre: (s) => s.level === 1, apply: (s) => (s.level === 1 ? { level: 2 } : refuse('only level 1')), post: ${post} }],
  invariants: [${invariants}],
};`;
const COUNT = (top) => `
const model = {
  name: 'count',
  init: () => ({ n: 0 }),
  terminal: (s) => s.n === ${top},
  actions: [{ name: 'inc', pre: (s) => s.n < ${top}, apply: (s) => { if (s.n >= ${top}) throw new Error('top'); return { n: s.n + 1 }; }, post: (before, after) => after.n === before.n + 1 || 'one more' }],
  invariants: [],
};`;
const WORDS = (post) => `
const refuse = (message) => { throw new Error(message); };
const model = {
  name: 'words',
  init: () => ({ status: 'open' }),
  terminal: () => true,
  actions: [{ name: 'close', pre: (s) => s.status === 'open', apply: (s) => (s.status === 'open' ? { status: 'closed' } : refuse('only open')), post: ${post} }],
  invariants: [],
};`;
// The same count with a second step that changes another field, so that values of n come again in later states, after the pool is full.
const COUNT_FLIP = (top) => `
const refuse = (message) => { throw new Error(message); };
const model = {
  name: 'countflip',
  init: () => ({ n: 0, flipped: false }),
  terminal: (s) => s.n === ${top} && s.flipped,
  actions: [
    { name: 'inc', pre: (s) => s.n < ${top}, apply: (s) => (s.n < ${top} ? { ...s, n: s.n + 1 } : refuse('top')), post: (before, after) => after.n === before.n + 1 || 'one more' },
    { name: 'flip', pre: (s) => !s.flipped, apply: (s) => (!s.flipped ? { ...s, flipped: true } : refuse('once')), post: (before, after) => after.flipped === true || 'flipped' },
  ],
  invariants: [],
};`;
// A step from 0 to 10 whose postcondition lets a window of differences through. The window is held outside the postcondition, so that no number of it is written
// out in the postcondition for the checker to find there: a value just below or just above the real one can only be found by asking one off.
const JUMP = (low, high) => `
const WINDOW = [${low}, ${high}];
const refuse = (message) => { throw new Error(message); };
const model = {
  name: 'jump',
  init: () => ({ n: 0 }),
  terminal: () => true,
  actions: [{ name: 'jump', pre: (s) => s.n === 0, apply: (s) => (s.n === 0 ? { n: 10 } : refuse('only from 0')), post: (before, after) => { const by = after.n - before.n; return (by >= WINDOW[0] && by <= WINDOW[1]) || 'n is off'; } }],
  invariants: [],
};`;
const pinnedDetail = (box, name, model, env = {}) => JSON.parse(run(box, name, tiny(model), { args: ['--json'], env }).stdout).checks.find((check) => check.name.startsWith('pinned:'));

test('pinned is a sample and says so: its level is sampled, its line counts what it asked, and it asks about the numbers and words that the spec writes out', () => {
  const box = sandbox();
  const example = JSON.parse(run(box, 'sample-example', NEW, { args: ['--json'] }).stdout);
  const pinned = example.checks.filter((check) => check.name.startsWith('pinned:'));
  assert.deepEqual(pinned.map((check) => check.name), ['pinned:pay', 'pinned:ship', 'pinned:deliver', 'pinned:cancel', 'pinned:refund']);
  assert.deepEqual([...new Set(pinned.map((check) => check.level))], ['sampled'], 'the search is exhaustive and a pinned pass is still not a proof');
  assert.deepEqual([...new Set(example.checks.filter((check) => !check.name.startsWith('pinned:')).map((check) => check.level))], ['exhaustive'], 'the other lines are what they were');
  assert.match(lineOf(run(box, 'sample-text', NEW), 'pinned:pay'), /^pass {2}pinned:pay\. paid, status pinned\. Each was asked against up to \d+ other values, a sample and not a proof$/);
  assert.equal(pinnedDetail(box, 'sample-cut', COUNT(7), { MAX_STATES: '3' }).level, 'bounded', 'a search that stopped at a bound makes every line of it bounded, a pinned one too');

  // The value that a postcondition writes out is asked about, so a postcondition that lets 100 through is found, which the pool of the model alone would miss.
  const named = run(box, 'sample-named', tiny(LEVEL('(before, after) => after.level === 2 || after.level === 100')));
  assert.equal(named.status, 1, named.stdout);
  assert.match(lineOf(named, 'pinned:bump'), /^FAIL {2}pinned:bump\. nothing says what level is after bump: after bump level is 2 and 100 would pass too\./);
  const byInvariant = run(box, 'sample-invariant', tiny(LEVEL("(before, after) => after.level > before.level || 'level goes up'", "{ name: 'known', holds: (s) => s.level === 1 || s.level === 2 || s.level === 100 || 'unknown level' }")));
  assert.match(lineOf(byInvariant, 'pinned:bump'), /^FAIL {2}pinned:bump\. nothing says what level is after bump: after bump level is 2 and 100 would pass too\./, 'and so is the one that an invariant writes out');
  const word = run(box, 'sample-word', tiny(WORDS("(before, after) => after.status === 'closed' || after.status === 'void' || 'closed or void'")));
  assert.match(lineOf(word, 'pinned:close'), /^FAIL {2}pinned:close\. nothing says what status is after close: after close status is "closed" and "void" would pass too\./, 'words count as much as numbers');
  const doubled = run(box, 'sample-doubled', tiny(WORDS('(before, after) => after.status === "closed" || after.status === "void" || "closed or void"')));
  assert.match(lineOf(doubled, 'pinned:close'), /^FAIL {2}pinned:close\. nothing says what status is after close: after close status is "closed" and "void" would pass too\./, 'a word written in double quotes is found as one written in single quotes is');
  const below = run(box, 'sample-below', tiny(JUMP(9, 10)));
  assert.match(lineOf(below, 'pinned:jump'), /^FAIL {2}pinned:jump\. nothing says what n is after jump: after jump n is 10 and 9 would pass too\./, 'a value one below the real one is asked about');
  const above = run(box, 'sample-above', tiny(JUMP(10, 11)));
  assert.match(lineOf(above, 'pinned:jump'), /^FAIL {2}pinned:jump\. nothing says what n is after jump: after jump n is 10 and 11 would pass too\./, 'and one above it');
  const exact = run(box, 'sample-exact', tiny(JUMP(10, 10)));
  assert.equal(exact.status, 0, 'a window of one difference pins the field:\n' + exact.stdout);
  const sentence = run(box, 'sample-sentence', tiny(WORDS("(before, after) => after.status === 'closed' || 'a closed order has the status closed'")));
  assert.equal(sentence.status, 0, 'the sentence of a postcondition is a value that is asked about, and it is refused like any other:\n' + sentence.stdout);
  assert.match(lineOf(sentence, 'pinned:close'), /^pass {2}pinned:close\. status pinned\. Each was asked against up to \d+ other values/);

  // The pool takes 8 values of a field. A model that holds exactly 8 loses none, and one that holds 9 says that it asked with 8.
  assert.doesNotMatch(pinnedDetail(box, 'sample-eight', COUNT(7)).detail, /holds more values/, 'the values 0 to 7 are eight, and all of them are in the pool');
  assert.match(pinnedDetail(box, 'sample-nine', COUNT(8)).detail, /^n pinned\. Each was asked against up to 9 other values, a sample and not a proof, and the model holds more values of n than the 8 it was asked with$/);
  // A value that comes again once the pool is full is a value the pool already holds. Only a value it has not got is one more.
  assert.doesNotMatch(pinnedDetail(box, 'sample-eight-again', COUNT_FLIP(7)).detail, /holds more values/, 'eight values of n, some of them seen again after the pool filled');
  assert.match(pinnedDetail(box, 'sample-nine-again', COUNT_FLIP(8)).detail, /holds more values of n than the 8 it was asked with$/);
  box.cleanup();
});

// The model allows pay of 1 to 3 while the order is open, and the order closes when 3 are paid. The code has no test for a whole number in it.
const LIVE = (params) => `
const refuse = (message) => { throw new Error(message); };
const model = {
  name: 'live',
  init: () => ({ status: 'open', paid: 0 }),
  terminal: () => true,
  actions: [{
    name: 'pay',
    params: ${params},
    pre: (s, amount) => s.status === 'open' && amount >= 1 && amount <= 3 && s.paid + amount <= 3,
    apply: (s, amount) => { if (s.status !== 'open') refuse('closed'); if (amount < 1) refuse('positive'); if (s.paid + amount > 3) refuse('too much'); const paid = s.paid + amount; return { status: paid === 3 ? 'closed' : 'open', paid }; },
    post: [(b, a, amount) => a.paid === b.paid + amount || 'paid grows by the amount', (b, a) => a.status === (a.paid === 3 ? 'closed' : 'open') || 'closed exactly when paid'],
  }],
  invariants: [],
};`;
const AFTER_LIST = '. A guard against a value nobody tried is never checked, so deleting it would pass. Add the values to params and let pre refuse them, or say why they cannot arrive with leavesOut.';

test('values counts a value only where the step can run, since a fraction offered only where pre refuses everything never reaches the guard', () => {
  const box = sandbox();
  const live = (name, params) => run(box, name, tiny(LIVE(params)));
  // The shape of issue 26 once more: nothing in the code tells a whole number from a fraction, and 0.5 is only offered in closed orders, where the status is what refuses.
  const closedOnly = live('live-closed-only', "(s) => (s.status === 'open' ? [-1, 0, 1, 4] : [-1, 0, 0.5, 1, 4])");
  assert.equal(closedOnly.status, 1, closedOnly.stdout);
  assert.deepEqual(failing(closedOnly), ['values:pay']);
  assert.equal(lineOf(closedOnly, 'values:pay'), 'FAIL  values:pay. pay was tried with [-1,0,1,4,0.5] and the list is missing a fraction where the step can run (a fraction was tried only in states where pre refuses every value, which asks no guard anything)' + AFTER_LIST);
  const two = live('live-two-kinds', "(s) => (s.status === 'open' ? [0, 1, 4] : [-1, 0.5])");
  assert.match(lineOf(two, 'values:pay'), /the list is missing a negative and a fraction where the step can run \(a negative and a fraction were tried only in states where pre refuses every value, which asks no guard anything\)\./);
  const mixed = live('live-mixed', "(s) => (s.status === 'open' ? [0, 1, 4] : [-1])");
  assert.match(lineOf(mixed, 'values:pay'), /the list is missing a negative and a fraction where the step can run \(a negative was tried only in states where pre refuses every value, which asks no guard anything\)\./, 'only the kind that was offered somewhere is named as offered in the wrong place');
  // A value past the most the model allows counts when it is refused where the step can run, and not when it is refused in a closed order.
  const past = live('live-past', "(s) => (s.status === 'open' ? [-1, 0, 0.5, 1, 2, 3] : [4])");
  assert.match(lineOf(past, 'values:pay'), /the list is missing a value above 3, the most the model allows\. A guard against/);
  const above = live('live-above', "(s) => (s.status === 'open' ? [-1, 0, 0.5, 1, 4] : [])");
  assert.equal(above.status, 0, 'a value is counted in the open order where it is refused, and an empty list in a closed one asks nothing\n' + above.stdout);

  // The kinds can be spread over the states, as long as each is offered in a state where the step can run.
  assert.equal(live('live-open-only', "(s) => (s.status === 'open' ? [-1, 0, 0.5, 1, 4] : [1])").status, 0);
  assert.equal(live('live-same', '() => [-1, 0, 0.5, 1, 4]').status, 0, 'one list for every state is the case that was always fine');
  assert.match(lineOf(live('live-open-only-line', "(s) => (s.status === 'open' ? [-1, 0, 0.5, 1, 4] : [1])"), 'values:pay'), /^pass {2}values:pay\. tried \[-1,0,0\.5,1,4\]$/);

  // A step that can run in no state has no value that was asked of a guard, and says so.
  const never = run(box, 'live-never', tiny(`
const model = {
  name: 'never',
  init: () => ({ n: 0 }),
  terminal: () => true,
  actions: [{ name: 'never', optional: true, params: () => [1, 2], pre: () => false, apply: () => { throw new Error('no'); } }],
  invariants: [],
};`));
  assert.equal(never.status, 0, never.stdout);
  assert.match(lineOf(never, 'values:never'), /^pass {2}values:never\. tried \[1,2\], but in no state could the step run, so no guard was asked about any of it$/);
  box.cleanup();
});

test('a value that is not a number leaves the values question on for the numbers of the list, since a null in the list cannot hide a missing fraction', () => {
  const box = sandbox();
  // LIVE with a test for the type added, so that a null or an undefined is refused by the code as the model refuses it and only the list is in question.
  // Nothing in the code tells a whole number from a fraction: the defect of issue 26.
  const typed = (params) => {
    const source = LIVE(params).replace("if (amount < 1) refuse('positive');", "if (typeof amount !== 'number' || amount < 1) refuse('positive');").replace('amount >= 1 && amount <= 3', "typeof amount === 'number' && amount >= 1 && amount <= 3");
    assert.notEqual(source, LIVE(params), 'the type test went in');
    return source;
  };
  const live = (name, params) => run(box, name, tiny(typed(params)));
  const missingAll = (shown) => 'FAIL  values:pay. pay was tried with ' + shown + ' and the list is missing zero, a negative, a fraction, a value above 3, the most the model allows and a value below 1, the least the model allows' + AFTER_LIST;
  // Before: one value that was not a number ended the question, and these four lists, which hold the numbers 1, 2 and 3 only, passed.
  for (const [name, params, shown] of [
    ['null', '() => [1, 2, 3, null]', '[1,2,3,null]'],
    ['undefined', '() => [1, 2, 3, undefined]', '[1,2,3,null]'],
    ['hole', '() => [1, , 3]', '[1,null,3]'],
    ['word', "() => [1, 2, 3, 'x']", '[1,2,3,"x"]'],
  ]) {
    const result = live('mixed-' + name, params);
    assert.equal(result.status, 1, name + '\n' + result.stdout);
    assert.deepEqual(failing(result), ['values:pay'], name);
    assert.equal(lineOf(result, 'values:pay'), missingAll(shown), name);
  }
  // The numbers of a mixed list are asked the same questions as a list of numbers alone. A fraction missing from it is named, with the rest present.
  const noFraction = live('mixed-no-fraction', '() => [-1, 0, 1, 4, null]');
  assert.deepEqual(failing(noFraction), ['values:pay']);
  assert.equal(lineOf(noFraction, 'values:pay'), 'FAIL  values:pay. pay was tried with [-1,0,1,4,null] and the list is missing a fraction' + AFTER_LIST);
  // A list that has every kind and a value that is not a number passes, and says what was tried.
  const whole = live('mixed-whole', '() => [-1, 0, 0.5, 1, 4, null]');
  assert.equal(whole.status, 0, whole.stdout);
  assert.match(lineOf(whole, 'values:pay'), /^pass {2}values:pay\. tried \[-1,0,0\.5,1,4,null\]$/);
  // A step on words asks nothing about zero, a negative and a fraction, and says so, whether the list holds no number or a number that the model refuses.
  for (const [name, list, shown] of [['no-number', "['a', 'b', null]", '["a","b",null]'], ['refused-number', "['a', 'b', 5]", '["a","b",5]']]) {
    const names = run(box, name, tiny(`
const model = {
  name: 'rename',
  init: () => ({ name: '' }),
  terminal: () => true,
  actions: [{ name: 'rename', params: () => ${list}, pre: (s, name) => s.name === '' && typeof name === 'string', apply: (s, name) => { if (s.name !== '' || typeof name !== 'string') throw new Error('not a name'); return { name }; }, post: (before, after, name) => after.name === name || 'the name is the one given' }],
  invariants: [],
};`));
    assert.equal(names.status, 0, name + '\n' + names.stdout);
    assert.equal(lineOf(names, 'values:rename'), 'pass  values:rename. tried ' + shown + '. They are not all numbers, so zero, a negative and a fraction are not asked for', name);
  }
  // A step that the model lets take a number and a word is not a step on numbers either.
  const either = run(box, 'number-or-word', tiny(`
const model = {
  name: 'either',
  init: () => ({ v: 'none' }),
  terminal: () => true,
  actions: [{ name: 'set', params: () => [3, 'none', 'x'], pre: (s, v) => s.v === 'none' && (v === 3 || v === 'x'), apply: (s, v) => { if (s.v !== 'none' || (v !== 3 && v !== 'x')) throw new Error('not allowed'); return { v }; }, post: (before, after, v) => after.v === v || 'v is the one given' }],
  invariants: [],
};`));
  assert.equal(either.status, 0, either.stdout);
  assert.equal(lineOf(either, 'values:set'), 'pass  values:set. tried [3,"none","x"]. They are not all numbers, so zero, a negative and a fraction are not asked for');
  box.cleanup();
});

// A model whose pieces can be set one at a time to something that throws or returns the wrong thing.
const THROWS = (parts = {}) => `
const refuse = (message) => { throw new Error(message); };
const model = {
  name: 'throws',
  init: ${parts.init ?? '() => ({ n: 0 })'},
  terminal: ${parts.terminal ?? '() => true'},
  actions: [{ name: 'up', ${parts.params ? `params: ${parts.params}, leavesOut: 'the test needs one value only',` : ''} pre: ${parts.pre ?? '(s) => s.n === 0'}, apply: ${parts.apply ?? "(s) => (s.n === 0 ? { n: 1 } : refuse('only from 0'))"}, post: ${parts.post ?? "(before, after) => after.n === before.n + 1 || 'n goes up'"} }],
  invariants: [${parts.invariants ?? ''}],${parts.liveness ? `\n  liveness: [${parts.liveness}],` : ''}
};`;

// The least value that the step accepts is refused in another state, and nothing below it is tried.
const TAKE = `
const refuse = (message) => { throw new Error(message); };
const model = {
  name: 'take',
  init: () => ({ n: 0 }),
  terminal: (s) => s.n === 2,
  actions: [{ name: 'take', params: () => [1, 2, 3], pre: (s, by) => s.n < 2 && by === 1 + s.n, apply: (s, by) => (s.n < 2 && by === 1 + s.n ? { n: s.n + 1 } : refuse('not this one')), post: (before, after) => after.n === before.n + 1 || 'one more' }],
  invariants: [],
};`;

test('a value below the least that the step accepts is asked for, even when that least one was refused in another state', () => {
  const box = sandbox();
  const take = run(box, 'take', tiny(TAKE));
  assert.equal(take.status, 1, take.stdout);
  assert.deepEqual(failing(take), ['values:take']);
  assert.equal(lineOf(take, 'values:take'), 'FAIL  values:take. take was tried with [1,2,3] and the list is missing zero, a negative, a fraction and a value below 1, the least the model allows' + AFTER_LIST);
  box.cleanup();
});

test('a function of the model that throws is not a crash: in a check it is that check failing, with the step that led there, and in the definition it is a model that cannot be read', () => {
  const box = sandbox();
  const name = (() => { let count = 0; return () => `throws-${(count += 1)}`; })();
  const go = (parts) => run(box, name(), tiny(THROWS(parts)));
  const noStack = (result) => assert.doesNotMatch(result.stderr, /\n\s+at /, 'no stack of the checker is printed:\n' + result.stderr);

  // In a check of a state the run reached.
  const post = go({ post: "() => { throw new Error('post boom'); }" });
  assert.equal(post.status, 1, post.stdout + post.stderr);
  assert.deepEqual(failing(post), ['post:up']);
  assert.equal(lineOf(post, 'post:up'), 'FAIL  post:up. it threw: post boom. Steps: up.');
  noStack(post);
  assert.equal(lineOf(go({ post: "() => { throw 'a plain string'; }" }), 'post:up'), 'FAIL  post:up. it threw: a plain string. Steps: up.', 'what is thrown need not be an error');
  assert.equal(lineOf(go({ apply: "() => { throw 'a plain string'; }" }), 'guard:up'), 'FAIL  guard:up. the model allows up but the implementation refused it: a plain string. Steps: up.', 'a step the model allows and the code refuses says what the code said, whatever it threw');
  // A postcondition may be a list of clauses. A clause that holds does not end the list, the first that does not hold is the answer, a throw in it included, and the ones after it are not run.
  assert.equal(lineOf(go({ post: "[() => true, () => { throw new Error('second boom'); }]" }), 'post:up'), 'FAIL  post:up. it threw: second boom. Steps: up.');
  assert.equal(lineOf(go({ post: "[() => 'the first says no', () => { throw new Error('never run'); }]" }), 'post:up'), 'FAIL  post:up. the first says no. Steps: up.');
  const invariant = go({ invariants: "{ name: 'boom', holds: () => { throw new Error('inv boom'); } }" });
  assert.equal(invariant.status, 1, invariant.stdout + invariant.stderr);
  assert.equal(lineOf(invariant, 'inv:boom'), 'FAIL  inv:boom. it threw: inv boom (and 1 more).', 'the first state is the start, and the second is the one after the step');
  noStack(invariant);

  // A step that hands back nothing has made no state, and the run goes on to say so, once, as the failure of the step.
  const nothing = go({ apply: "(s) => { if (s.n !== 0) refuse('only from 0'); }" });
  assert.equal(nothing.status, 1, nothing.stdout + nothing.stderr);
  assert.deepEqual(failing(nothing), ['post:up'], 'the step was possible, so coverage has nothing to add');
  assert.equal(lineOf(nothing, 'post:up'), 'FAIL  post:up. up returned undefined, and that is not a state (an object with fields). Steps: up.');
  assert.equal(lineOf(go({ apply: '(s) => (s.n === 0 ? null : refuse("only from 0"))' }), 'post:up'), 'FAIL  post:up. up returned null, and that is not a state (an object with fields). Steps: up.');
  assert.equal(lineOf(go({ apply: '(s) => (s.n === 0 ? [1] : refuse("only from 0"))' }), 'post:up'), 'FAIL  post:up. up returned [1], and that is not a state (an object with fields). Steps: up.', 'a list is not an object with fields either');
  assert.equal(lineOf(go({ apply: '(s) => { if (s.n === 0) return { n: 1 }; }' }), 'guard:up'), 'FAIL  guard:up. the model forbids up but the implementation returned undefined instead of refusing it, and that is not a state. Steps: up, up.');
  const numbers = run(box, 'throws-numbers', tiny(`
const model = {
  name: 'numbers',
  init: () => 0,
  terminal: () => true,
  actions: [{ name: 'up', pre: (s) => s === 0, apply: (s) => { if (s !== 0) throw new Error('only from 0'); } }],
  invariants: [],
};`));
  assert.equal(lineOf(numbers, 'post:up'), 'FAIL  post:up. up returned undefined, and that is not a state. Steps: up.', 'a model of numbers asks for no fields, and undefined is still no state');

  // In the definition of the model. Nothing is said about the model, because nothing was explored.
  const unreadable = [
    [{ pre: "() => { throw new Error('pre boom'); }" }, 'the step up: pre threw on {"n":0}: pre boom'],
    [{ params: '() => [1]', pre: "(s, by) => { if (by === 1) throw new Error('pre boom'); return false; }" }, 'the step up: pre threw on {"n":0} with 1: pre boom'],
    [{ params: "() => { throw new Error('params boom'); }" }, 'the step up: params threw on {"n":0}: params boom'],
    [{ params: '() => 5' }, 'the step up: params returns a list of values, and it returned 5 on {"n":0}'],
    [{ init: "() => { throw new Error('init boom'); }" }, 'init threw: init boom'],
    [{ pre: '() => false', terminal: "() => { throw new Error('terminal boom'); }" }, 'terminal threw on {"n":0}: terminal boom'],
    [{ liveness: "{ name: 'reach', from: () => true, to: () => { throw new Error('to boom'); } }" }, 'the liveness property reach: to threw on {"n":0}: to boom'],
    [{ liveness: "{ name: 'reach', from: () => { throw new Error('from boom'); }, to: () => false }" }, 'the liveness property reach: from threw on {"n":0}: from boom'],
  ];
  for (const [parts, message] of unreadable) {
    const result = go(parts);
    assert.equal(result.status, 2, message + '\n' + result.stdout + result.stderr);
    assert.equal(result.stderr, `The model cannot be read.\n  ${message}\n`);
    assert.equal(result.stdout, '', 'nothing was explored, so nothing is said about the model');
  }
  for (const [what, init] of [['a BigInt', '() => ({ n: 0n })'], ['a circle', '() => { const a = { n: 0 }; a.self = a; return a; }']]) {
    const result = go({ init });
    assert.equal(result.status, 2, what + '\n' + result.stdout + result.stderr);
    assert.match(result.stderr, /^The model cannot be read\.\n {2}a state or a value is not plain JSON data, and states are compared as text: /, what);
    noStack(result);
  }
  box.cleanup();
});

test('a limit that is not a whole number stops the run with its name and what was given, and a value that is allowed still works', () => {
  const box = sandbox();
  const settings = (env) => run(box, 'settings', NEW, { env });
  const refused = [
    [{ MAX_STATES: 'abc' }, ['MAX_STATES is a whole number from 1, and it is "abc"']],
    [{ MAX_STATES: '-5' }, ['MAX_STATES is a whole number from 1, and it is "-5"']],
    [{ MAX_STATES: '0' }, ['MAX_STATES is a whole number from 1, and it is "0"']],
    [{ MAX_STATES: '' }, ['MAX_STATES is a whole number from 1, and it is ""']],
    [{ MAX_STATES: '2.5' }, ['MAX_STATES is a whole number from 1, and it is "2.5"']],
    [{ MAX_DEPTH: 'abc' }, ['MAX_DEPTH is a whole number from 0, and it is "abc"']],
    [{ MAX_DEPTH: '-1' }, ['MAX_DEPTH is a whole number from 0, and it is "-1"']],
    [{ MAX_PINS: '0' }, ['MAX_PINS is a whole number from 1, and it is "0"']],
    [{ MAX_PINS: 'x' }, ['MAX_PINS is a whole number from 1, and it is "x"']],
    [{ MAX_OFF_MODEL: '0' }, ['MAX_OFF_MODEL is a whole number from 1, and it is "0"']],
    [{ PROGRESS_SECONDS: 'abc' }, ['PROGRESS_SECONDS is a number from 0, and it is "abc"']],
    [{ PROGRESS_SECONDS: '-1' }, ['PROGRESS_SECONDS is a number from 0, and it is "-1"']],
    // Nothing, and a gap, are not 0 although Number() reads them so; a fraction is no count of states; infinity is no number of seconds.
    [{ PROGRESS_SECONDS: '' }, ['PROGRESS_SECONDS is a number from 0, and it is ""']],
    [{ PROGRESS_SECONDS: '  ' }, ['PROGRESS_SECONDS is a number from 0, and it is "  "']],
    [{ PROGRESS_SECONDS: 'Infinity' }, ['PROGRESS_SECONDS is a number from 0, and it is "Infinity"']],
    [{ MAX_PINS: '2.5' }, ['MAX_PINS is a whole number from 1, and it is "2.5"']],
    [{ MAX_OFF_MODEL: '1e400' }, ['MAX_OFF_MODEL is a whole number from 1, and it is "1e400"']],
    [{ MAX_STATES: 'a', MAX_PINS: 'b' }, ['MAX_STATES is a whole number from 1, and it is "a"', 'MAX_PINS is a whole number from 1, and it is "b"']],
  ];
  for (const [env, lines] of refused) {
    const result = settings(env);
    assert.equal(result.status, 2, JSON.stringify(env) + '\n' + result.stdout + result.stderr);
    assert.equal(result.stderr, `The settings cannot be read.\n${lines.map((line) => `  ${line}\n`).join('')}`, JSON.stringify(env));
    assert.equal(result.stdout, '', 'nothing was explored');
  }
  for (const env of [{ MAX_DEPTH: '0' }, { MAX_DEPTH: 'Infinity' }, { MAX_STATES: 'Infinity' }, { MAX_STATES: '50' }, { MAX_PINS: '1' }, { MAX_OFF_MODEL: '1' }, { PROGRESS_SECONDS: '0.5' }, { PROGRESS_SECONDS: '0' }]) {
    const result = settings(env);
    assert.ok(result.status === 0 || result.status === 1, JSON.stringify(env) + ' is a setting: ' + result.stderr);
    assert.match(result.stdout, /^Model order workflow/, JSON.stringify(env));
  }
  // The bound that a typo used to switch off is a bound again: MAX_STATES=50 stops an endless search and says so, where "abc" used to run until it was killed.
  const endless = run(box, 'settings-endless', swap(NEW, GUARD, ''), { env: { MAX_STATES: '50' } });
  assert.match(endless.stdout, /^BOUNDED\. The exploration stopped at 50 states\./m);
  box.cleanup();
});

// ---- The planted case. The same single-edit defects, planted by 100x verify mutate in the implementation of each example. ----
function plant(box, name, checker) {
  const source = fs.readFileSync(checker, 'utf8').split('\n');
  const from = source.findIndex((line) => line.startsWith('// ---- The implementation under test')) + 1;
  const to = source.findIndex((line) => line.startsWith('// ---- The model.'));
  assert.ok(from > 0 && to > from, 'the implementation block is found by its header');
  const project = path.join(box.dir, name);
  fs.mkdirSync(path.join(project, 'verify'), { recursive: true });
  fs.copyFileSync(checker, path.join(project, 'verify', 'check.mjs'));
  // The command inherits this environment. A defect that opens an endless set of states stops at 20000 of them and is reported as BOUNDED, which is
  // a failure, instead of running to the 200000 of the default. The model has about 40 states, so nothing that is correct comes near the bound.
  const verify = (...args) => cli(['verify', '--root', project, ...args], { cwd: project, env: { ...box.env, MAX_STATES: '20000' } });
  const add = verify('add', 'order', '--kind', 'precondition', '--property', 'A payment is refused unless the order is open and the amount is a whole number inside what is owed', '--covers', 'verify/check.mjs', '--command', 'node verify/check.mjs', '--level', 'exhaustive');
  assert.equal(add.code, 0, add.err);
  assert.equal(verify('run').code, 0, 'the check is green before anything is planted');
  const result = verify('mutate', 'order', '--file', 'verify/check.mjs', '--lines', `${from}-${to}`, '--jobs', '4', '--timeout', '120', '--json');
  assert.equal(result.code, 0, result.err);
  return JSON.parse(result.out);
}

test('the same 95 planted defects: 77 are caught by the checker of 0.1.4, which misses the three kinds the article found, and all 95 by the one that ships now', { timeout: 1500000 }, () => {
  const box = sandbox();
  const old = plant(box, 'old', FROZEN);
  assert.deepEqual([old.planted, old.killed, old.survived, old.invalid], [95, 77, 18, 0], JSON.stringify(old.defects.filter((d) => d.status === 'survived').map((d) => d.label)));
  const alive = old.defects.filter((defect) => defect.status === 'survived').map((defect) => defect.label);
  assert.ok(alive.includes('operand: delete !Number.isInteger(amount) ||'), 'the value nobody tried: issue 26');
  assert.ok(alive.includes("word: 'open' becomes 'cancelled'"), 'the status no postcondition named: a part payment that cancels the order');
  assert.ok(alive.filter((label) => /^throw: .* becomes return state;$/.test(label)).length >= 4, 'a refusal that hands the state back counted as a refusal, at least four of them');

  const now = plant(box, 'now', CHECKER);
  assert.deepEqual([now.planted, now.killed, now.survived, now.invalid], [95, 95, 0, 0], JSON.stringify(now.defects.filter((d) => d.status === 'survived').map((d) => d.label)));
  assert.equal(now.score, 1);
  box.cleanup();
});

test('the guides name only flags, checks and options that exist, and the line range and numbers they print are the ones measured here', () => {
  const guide = fs.readFileSync(path.join(ROOT, 'skills', '100x', 'references', 'properties.md'), 'utf8');
  const doc = fs.readFileSync(path.join(ROOT, 'docs', 'verification.md'), 'utf8');
  const help = cli(['verify', '--help']).out;
  const ticks = (text) => [...text.matchAll(/`([^`\n]+)`/g)].map((hit) => hit[1]);
  const section = (text, heading) => { const at = text.indexOf('\n## ' + heading); assert.ok(at >= 0, heading); const end = text.indexOf('\n## ', at + 4); return text.slice(at, end === -1 ? undefined : end); };

  // Every flag that the sections about the measure put in backticks is in the command's own help.
  const about = section(guide, 'Write the model so that a defect cannot hide') + section(doc, 'What a pass can hide');
  const flags = new Set([...ticks(about), ...about.matchAll(/\$ (100x verify mutate .*)/g)].flatMap((tick) => [...String(Array.isArray(tick) ? tick[1] : tick).matchAll(/--[a-z][a-z-]*/g)].map((hit) => hit[0])));
  assert.ok(flags.size >= 5, 'the guides name the flags of mutate: ' + [...flags].join(' '));
  for (const flag of flags) assert.ok(help.includes(flag + ' ') || help.includes(flag + '\n'), `${flag} is in 100x verify --help`);

  // Every check and option name is one the engine has: the names printed for the example, and the words the model reads.
  const names = JSON.parse(spawnSync(process.execPath, [CHECKER, '--json'], { encoding: 'utf8', env: cleanEnv() }).stdout).checks.map((check) => check.name.split(':')[0]);
  for (const kind of ['values', 'pinned', 'guard']) {
    assert.ok(names.includes(kind), `the example prints ${kind}:<step>`);
    assert.ok(guide.includes('`' + kind + ':<step>`'), `the guide names ${kind}:<step>`);
  }
  for (const option of ['leavesOut', 'free', 'pinned', 'refuses', 'params', 'post']) assert.ok(NEW.includes(option) && guide.includes('`' + option), `${option} is read by the engine and named in the guide`);
  for (const style of ["'throw'", "'unchanged'"]) assert.ok(NEW.includes(style) && guide.includes(style), `${style} is a refusal style of the engine`);

  // The line range of the command in the guide is the implementation block of the file that ships, and the numbers are the ones the planted test asserts.
  const source = NEW.split('\n');
  const from = source.findIndex((line) => line.startsWith('// ---- The implementation under test')) + 1;
  const to = source.findIndex((line) => line.startsWith('// ---- The model.'));
  assert.ok(doc.includes(`--lines ${from}-${to}`), `docs/verification.md runs mutate on --lines ${from}-${to}, the implementation block of the example. Update it when the block moves`);
  assert.ok(doc.includes(`(lines ${from} to ${to})`), 'and its sample report names the same lines');
  assert.ok(help.includes(`mutate order --lines ${from}-${to} `), `the example in 100x verify --help uses the same lines, ${from}-${to}`);
  assert.ok(doc.includes('| as 0.1.4 shipped it | 95 | 77 | 18,'), 'the first row of the table is the planted test');
  assert.ok(doc.includes('| this version | 95 | 95 | 0 |'), 'and so is the second');
});
