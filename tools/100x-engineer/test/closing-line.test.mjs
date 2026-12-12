import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { closingLine, closingLineOf, lightOf, modeName } from '../lib/closing-line.mjs';
import { LINEUP_MAX, lineupProblem, modelName, shownLineup } from '../lib/lineup.mjs';
import { helperModelsSince } from '../lib/spend.mjs';
import { cli, sandbox } from './helpers.mjs';
import { makeProject, runJson } from './projects.mjs';

const finish = (box, ...args) => cli(['finish', ...args], { cwd: box.project, env: box.env });
const lines = (out) => out.trimEnd().split('\n');

const CHECK = { kind: 'main-flow', status: 'pass' };
const SOLO = { mode: 'solo', verdict: 'ship', mustNotBreak: [CHECK], review: { status: 'reviewed', model: 'Claude Sonnet 5.5', solo: true, sameAsBuilder: true, rounds: { lastReady: true } } };
const NORMAL = { verdict: 'ship', mustNotBreak: [CHECK], review: { status: 'reviewed', model: 'muse-wonder-1.0', rounds: { lastReady: true } } };

test('the last line finish prints is the closing line, after the pointer, the warnings and the reminders', () => {
  const box = sandbox();
  makeProject(box);
  fs.writeFileSync(path.join(box.project, '.100x', 'watchdog.json'), JSON.stringify({ scheduledTaskId: 'x' }));
  assert.equal(cli(['run', 'set', 'lineup', '80% Sonnet-med, 20% Sonnet-max'], { cwd: box.project, env: box.env }).code, 0);
  const done = finish(box);
  assert.equal(done.code, 0, done.err + done.out);
  const all = lines(done.out);
  assert.equal(all.at(-1), '100x: no helpers; 80% Sonnet-med, 20% Sonnet-max. green light');
  assert.match(all.at(-2), /^It is on the report page with every finished run\. Call `100x-report` to open that page\.$/);
  assert.ok(all.findIndex((line) => line.startsWith('note  A watchdog is armed')) < all.length - 2, 'a reminder comes before the pointer and the closing line');
  assert.equal(all.filter((line) => /\b(green|yellow|red) light\b/.test(line)).length, 1, 'one light in the whole message');
  box.cleanup();
});

test('with no lineup written the line names only what 100x recorded, and helpers of an earlier run are not counted', () => {
  const box = sandbox();
  makeProject(box);
  const ledger = path.join(box.project, '.100x', 'helpers.jsonl');
  const row = (at, model) => `${JSON.stringify({ at, model, status: 'finished', seconds: 5, tokens: 10, agentId: null })}\n`;
  fs.writeFileSync(ledger, row('2020-01-01T00:00:00.000Z', 'an-old-model') + row(new Date(Date.now() + 60000).toISOString(), 'this-runs-model') + row(new Date(Date.now() + 61000).toISOString(), 'this-runs-model'));
  const done = finish(box);
  assert.equal(done.code, 0, done.err + done.out);
  const last = lines(done.out).at(-1);
  assert.equal(last, '100x: 2 helper runs; judge muse-wonder-1.0; this-runs-model x2. green light');
  assert.doesNotMatch(last, /an-old-model|%/, 'no model of an earlier run, and no split it cannot know');
  box.cleanup();
});

test('finish --json prints the run and nothing after it, and --check says when no lineup is written', () => {
  const box = sandbox();
  makeProject(box);
  const check = finish(box, '--check');
  assert.equal(check.code, 0, check.err + check.out);
  assert.match(check.out, /warn\s+no lineup is written, so the closing line names only what 100x recorded and no split\. Say who worked, in your own words and only as far as you know it, with `100x run set lineup/);
  assert.equal(cli(['run', 'set', 'lineup', 'one model, two efforts'], { cwd: box.project, env: box.env }).code, 0);
  assert.doesNotMatch(finish(box, '--check').out, /no lineup is written/);
  const bare = sandbox();
  cli(['init', '--no-git'], { cwd: bare.project, env: bare.env });
  const none = finish(bare, '--check');
  assert.equal(none.code, 1, 'a folder with no run is still refused, and not by a crash');
  assert.match(none.out, /^error /m);
  assert.doesNotMatch(none.out + none.err, /TypeError|Cannot read/);
  bare.cleanup();
  const json = finish(box, '--json');
  assert.equal(json.code, 0, json.err);
  assert.equal(JSON.parse(json.out).lineup, 'one model, two efforts', 'the whole output is the run as JSON');
  box.cleanup();
});

test('run set lineup keeps the text as typed and turns away what would break the line', () => {
  const box = sandbox();
  makeProject(box);
  const set = (...words) => cli(['run', 'set', 'lineup', ...words], { cwd: box.project, env: box.env });
  const stored = () => JSON.parse(fs.readFileSync(path.join(box.project, '.100x', 'run.json'), 'utf8')).lineup;
  assert.equal(set('80').code, 0);
  assert.equal(stored(), '80', 'a number typed alone stays text');
  assert.equal(set('80%', 'Sonnet-med,', '20%', 'Sonnet-max').code, 0);
  assert.equal(stored(), '80% Sonnet-med, 20% Sonnet-max');
  for (const [text, why] of [['   ', /lineup is empty/], ['one\ntwo', /one line/], ['bell\u0007', /one line/], ['x'.repeat(LINEUP_MAX + 1), /101 characters, and 100 is the most/], ['all done. green light', /leave out "green light"/], ['Red   Light ahead', /leave out/], ['100x-solo: single agent enforced; Sonnet', /only the middle of the line/], ['text \u202eturned around', /hidden character/], ['zero\u200bwidth', /hidden character/]]) {
    const refused = set(text);
    assert.equal(refused.code, 1, `${JSON.stringify(text)} is refused`);
    assert.match(refused.err + refused.out, why);
    assert.doesNotMatch(refused.err + refused.out, /Sonnet|Muse|Claude|\d+%/, 'a refusal does not hand the agent a ready-made split to copy');
    assert.equal(stored(), '80% Sonnet-med, 20% Sonnet-max', 'a refused text leaves the old one');
  }
  assert.equal(set('x'.repeat(LINEUP_MAX)).code, 0, 'the longest allowed text is accepted');
  assert.equal(set('\u{1F600}'.repeat(LINEUP_MAX)).code, 0, 'an emoji counts as one character, as a reader counts it, though it takes two units of a string');
  assert.equal(stored(), '\u{1F600}'.repeat(LINEUP_MAX));
  assert.match(set('\u{1F600}'.repeat(LINEUP_MAX + 1)).err, /101 characters, and 100 is the most/);
  assert.match(lineupProblem('half \ud83d of an emoji'), /hidden character/, 'half of an emoji left alone would print as a broken mark');
  assert.equal(cli(['run', 'set', 'polishPasses', '2'], { cwd: box.project, env: box.env }).code, 0, 'another key is not held to the lineup rules');
  assert.equal(cli(['run', 'set', 'title', 'Glow'], { cwd: box.project, env: box.env }).code, 0);
  assert.match(lineupProblem(42), /lineup is empty/, 'a value that is not text is refused, not a crash');
  assert.match(lineupProblem(null), /lineup is empty/);
  for (let again = 0; again < 3; again += 1) assert.match(lineupProblem('ok \u202e'), /hidden character/, 'asking again gives the same answer');
  for (const dashed of ['red\u2011light', 'green\u2013light run', 'Yellow \u2014 light']) assert.match(lineupProblem(dashed), /leave out/, `${dashed} is a light word`);
  box.cleanup();
});

test('a lineup written by hand that run set would have refused is cut or left out, so the line stays one line with one light', () => {
  assert.equal(shownLineup('a\n\tb \u0007 c'), 'a b c');
  assert.equal(shownLineup('ok \u202e'), 'ok', 'a mark that turns text around is dropped, so it cannot run on into the light');
  assert.equal(shownLineup('zero\u200bwidth\ufeff'), 'zero width');
  assert.equal(closingLine({ ...SOLO, review: { ...SOLO.review, model: 'Model\u202e' } }), '100x-solo: single agent enforced; all work by Model. green light, self-judged', 'a model name is held to the same rule');
  assert.match(lineupProblem('ok \u202e'), /hidden character/);
  assert.equal(closingLine({ ...SOLO, review: { ...SOLO.review, model: 'Model Red light' } }), '100x-solo: single agent enforced; all work by unnamed model. green light, self-judged', 'a model name that holds a light word is not shown, so the line keeps one light');
  assert.equal(modelName('gpt\nRed - light'), 'unnamed model');
  assert.equal(modelName('  Claude\u202e Sonnet 5.5  '), 'Claude Sonnet 5.5');
  assert.equal(shownLineup('x'.repeat(5000)).length, LINEUP_MAX);
  const cutEmoji = shownLineup('\u{1F600}'.repeat(150));
  assert.equal([...cutEmoji].length, LINEUP_MAX, 'cut by characters');
  assert.doesNotMatch(cutEmoji, /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/, 'a cut never leaves half of an emoji');
  assert.equal(shownLineup('half \ud83d of an emoji'), 'half of an emoji', 'half of an emoji left alone is dropped');
  assert.ok(shownLineup('x'.repeat(5000)).endsWith('…'));
  for (const bad of [undefined, null, 42, ['a'], '', '  \n ', 'all green light', '100x: pasted whole line']) assert.equal(shownLineup(bad), null, JSON.stringify(bad));
  assert.equal(lineupProblem('80% Sonnet-med, 20% Sonnet-max'), null);
  const line = closingLine({ ...SOLO, lineup: 'shipped, green light' });
  assert.equal(line, '100x-solo: single agent enforced; all work by Claude Sonnet 5.5. green light, self-judged');
  assert.equal(closingLine({ ...SOLO, lineup: '...' }), line, 'a lineup that is only dots says nothing, so the recorded words are used');
  assert.ok(closingLine({ ...SOLO, lineup: 'y'.repeat(5000), verdict: 'dud' }).length < 200);
  assert.equal(closingLine({ ...SOLO, lineup: 'a\nb' }), '100x-solo: single agent enforced; a b. green light, self-judged');
  assert.equal(closingLine({ ...SOLO, lineup: `${'w'.repeat(98)} ${'w'.repeat(20)}` }), `100x-solo: single agent enforced; ${'w'.repeat(98)}… green light, self-judged`, 'a cut ends in the ellipsis alone, with no full stop after it');
  assert.equal(shownLineup('red\u200blight ahead'), null, 'a hidden mark between the words does not hide a light from the line');
  assert.equal(shownLineup('\u200b100x-solo: pasted whole line'), null, 'nor does one in front of a whole line');
  assert.equal(shownLineup('red\u2011light'), null, 'nor does another kind of dash');
});

test('the light is earned: green only for a ship run that a judge did not refuse, and never for a dud, a failed check or a mockup', () => {
  const cases = [
    ['a judged ship run', NORMAL, 'green light'],
    ['judged by the builder', SOLO, 'green light, self-judged'],
    ['a solo run whose judge was not marked as the builder', { ...SOLO, review: { ...SOLO.review, sameAsBuilder: undefined } }, 'green light, self-judged'],
    ['a verdict that is not one of ship, fine or dud', { ...NORMAL, verdict: 'banana' }, 'yellow light: no clear verdict'],
    ['no verdict at all', { ...NORMAL, verdict: undefined }, 'yellow light: no clear verdict'],
    ['a dud', { ...NORMAL, verdict: 'dud' }, 'red light: needs work'],
    ['a dud with no check recorded', { ...NORMAL, verdict: 'dud', mustNotBreak: [] }, 'red light: needs work'],
    ['a dud the judge refused', { ...NORMAL, verdict: 'dud', review: { ...NORMAL.review, rounds: { lastReady: false } } }, 'red light: judge said no'],
    ['a judge that said no', { ...NORMAL, review: { ...NORMAL.review, rounds: { lastReady: false } } }, 'red light: judge said no'],
    ['a judge that gave no answer', { ...NORMAL, review: { ...NORMAL.review, rounds: { lastReady: null } } }, 'yellow light: no ship answer'],
    ['a failed check', { ...NORMAL, mustNotBreak: [{ kind: 'main-flow', status: 'fail' }] }, 'red light: check failed'],
    ['no check at all', { ...NORMAL, mustNotBreak: [] }, 'yellow light: no check'],
    ['no judge', { ...NORMAL, review: { status: 'unreviewed', note: 'no second model' } }, 'yellow light: no judge'],
    ['a fine verdict', { ...NORMAL, verdict: 'fine' }, 'yellow light: called fine'],
    ['a mockup that says ship', { mode: 'mockup', verdict: 'ship', mustNotBreak: [], review: { status: 'unreviewed' } }, 'yellow light: nobody judged it'],
    ['a screen that broke', { ...NORMAL, matrix: { totals: { broken: 3 }, viewports: 15 } }, 'red light: broken screens'],
  ];
  assert.equal(lightOf(null), 'yellow light: no judge', 'a missing run is not a crash');
  assert.match(closingLine(undefined), /^100x: no helpers; models not recorded\. yellow light: no judge$/);
  for (const [name, entry, light] of cases) assert.equal(lightOf(entry), light, name);
  assert.equal(lightOf({}), 'yellow light: no judge', 'a run with nothing in it is never green, and the worst missing proof is named first');
  assert.doesNotMatch(lightOf({ verdict: 'ship' }), /^green/, 'a ship verdict with nothing behind it is never green');
});

test('what the tool writes for a solo run says one agent, and the other modes name themselves', () => {
  assert.equal(closingLine(SOLO), '100x-solo: single agent enforced; all work by Claude Sonnet 5.5. green light, self-judged');
  assert.doesNotMatch(closingLine(SOLO, { helpers: [{ model: 'another', runs: 3 }] }), /helper|another/, 'a solo run has no helpers, whatever a ledger says');
  assert.equal(closingLine({ ...NORMAL, lineup: 'Sonnet-max builds, Opus judges.' }, { helpers: [{ model: 'm', runs: 1 }] }), '100x: 1 helper run; Sonnet-max builds, Opus judges. green light');
  assert.equal(closingLine({ mode: 'mockup', verdict: 'ship', review: { status: 'unreviewed' } }), '100x-mockup: one agent; models not recorded. yellow light: nobody judged it');
  assert.equal(modeName({}), '100x');
  assert.equal(modeName({}, { grind: true }), '100x-grind');
  assert.equal(modeName({}, { overnight: true, grind: true }), '100x-overnight');
  assert.equal(modeName({ mode: 'solo' }, { overnight: true }), '100x-solo', 'the run says solo before any modifier does');
  assert.equal(modeName(undefined), '100x');
});

test('an overnight or a grind run is known from the Modifiers of the project file and the settings, and the brief is not read', () => {
  const box = sandbox();
  cli(['init', '--no-git'], { cwd: box.project, env: box.env });
  const project = (modifiers, brief = 'a brief') => fs.writeFileSync(path.join(box.project, '.100x', 'project.md'), `# Demo\n\n## Brief\n${brief}\n\n## Modifiers\n${modifiers}\n\n## Pre-flight\nnone\n`);
  const line = () => closingLineOf(box.project, { ...NORMAL, startedAt: new Date().toISOString() }).split(':')[0];
  project('none');
  assert.equal(line(), '100x');
  project('Mode: overnight. 3 versions.');
  assert.equal(line(), '100x-overnight');
  project('none', 'Mode: overnight, written in the brief');
  assert.equal(line(), '100x', 'a brief that quotes the words does not make a night');
  project('Grind: yes');
  assert.equal(line(), '100x-grind');
  project('none');
  assert.equal(cli(['config', 'set', 'review.grind', 'true', '--local'], { cwd: box.project, env: box.env }).code, 0);
  assert.equal(line(), '100x-grind', 'the setting alone is enough');
  fs.rmSync(path.join(box.project, '.100x', 'project.md'));
  assert.equal(line(), '100x-grind', 'no project file is nothing, not a crash');
  box.cleanup();
});

test('a damaged helper ledger and a run with no start time still print a line', () => {
  const box = sandbox();
  makeProject(box);
  fs.writeFileSync(path.join(box.project, '.100x', 'helpers.jsonl'), 'not json\n{"at":"nope","model":"odd\\nmodel"}\n\n{"model":7}\n');
  const done = finish(box);
  assert.equal(done.code, 0, done.err + done.out);
  const last = lines(done.out).at(-1);
  assert.match(last, /^100x: 2 helper runs; judge muse-wonder-1\.0; (?:odd model x1, unnamed model x1|unnamed model x1, odd model x1)\. green light$/);
  assert.equal(lines(closingLineOf(box.project, runJson())).length, 1);
  fs.writeFileSync(path.join(box.project, '.100x', 'helpers.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), model: 'gpt\nRed light' })}\nnull\n42\n[1]\n"x"\n`);
  const named = lines(finish(box).out).at(-1);
  assert.equal(named, '100x: 1 helper run; judge muse-wonder-1.0; unnamed model x1. green light', 'a ledger model name that holds a light word is not shown, and a line that is not a row (null, a number, a list, text) is skipped without hiding the helpers that are there');
  box.cleanup();
});

test('helper rows are counted from the start of the run, the most used model first, and a tie by name', () => {
  const box = sandbox();
  fs.mkdirSync(path.join(box.project, '.100x'));
  const start = Date.parse('2026-01-01T00:00:00.000Z');
  const row = (at, model) => JSON.stringify({ at: typeof at === 'number' ? new Date(at).toISOString() : at, model, status: 'finished' });
  fs.writeFileSync(path.join(box.project, '.100x', 'helpers.jsonl'), [row(start - 1, 'old'), row(start, 'zeta'), row(start + 4, 'zeta'), row(start + 1, 'beta'), row(start + 2, 'beta'), row(start + 3, 'alpha'), row('not a time', 'gamma')].join('\n'));
  assert.deepEqual(helperModelsSince(box.project, start), [{ model: 'beta', runs: 2 }, { model: 'zeta', runs: 2 }, { model: 'alpha', runs: 1 }, { model: 'gamma', runs: 1 }], 'a row at the start counts, one before it does not, a row with no readable time counts');
  assert.deepEqual(helperModelsSince(box.project, start + 5), [{ model: 'gamma', runs: 1 }], 'only the row with no readable time is left');
  assert.deepEqual(helperModelsSince(path.join(box.dir, 'no-such-project'), start), []);
  box.cleanup();
});
