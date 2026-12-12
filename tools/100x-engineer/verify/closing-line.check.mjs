#!/usr/bin/env node
// Checks the line that ends what `100x finish` prints: the mode, who worked and a light.
//
//   node verify/closing-line.check.mjs [light] [shape] [words] [solo] [pure]
//
// light  The light is worked out from the run and nobody's words. Green exactly when the verdict is ship, a judge looked and did not refuse, no check failed or is missing,
//        no screen broke and the run is not a mockup. Red exactly when the verdict is dud, a check failed, a judge said no or a screen broke. Yellow in every other case.
//        A green or a plain "called fine" that a judge gave who was the builder's own model says self-judged, and no other light does.
// shape  Whatever the run, the lineup, the helpers and the model names hold, the line is one line under 200 characters with no control code, starts with its mode, ends with its one
//        light, shows the agent's lineup as written (cut at 100 characters) and falls back to the recorded words when the lineup is a light, a whole line or only dots.
// words  The words between the mode and the light are the agent's lineup when it is usable, and otherwise exactly what 100x recorded: how the run was staffed (single agent enforced,
//        one agent for a mockup, no helpers, or the count of helper runs) and the judge and helper models with their counts, cut at 100 characters, or that nothing was recorded.
// solo   What the tool writes for a solo run says one agent and names no helper, and a solo run that earns green says it judged itself.
// pure   Building the line leaves the run and the facts as they were, gives the same line twice, and does not depend on the order of the run's keys.
//
// Each group runs the real code (lib/closing-line.mjs) over every case below and compares it with a spec written here from the rules, not from the code.
// It prints `pass` or `FAIL` for each group and exits 1 on a FAIL.
// Level: sampled. Two grids, 73080 cases in all. The first is every mix of 3 modes, 5 verdicts, 5 judges, 3 check states, 2 screen states, 7 model names and 20 lineups (63000), taken
// with no helpers and no settings because the light and the words about the run cannot reach them. The second is every mix of 3 modes, a judged and an unjudged run, 7 model names,
// 20 lineups, 3 helper ledgers and 4 settings (10080), where the words about the helpers and the mode are decided.
// Nothing outside them is tried. The files it reads (project.md, the helper ledger, the settings) are covered by test/closing-line.test.mjs, not by this check.
import { closingLine, lightOf } from '../lib/closing-line.mjs';
import { LINEUP_MAX } from '../lib/lineup.mjs';

const only = new Set(process.argv.slice(2));
const wanted = (name) => only.size === 0 || only.has(name);
const problems = { light: [], shape: [], words: [], solo: [], pure: [] };
const cases = { light: 0, shape: 0, words: 0, solo: 0, pure: 0 };
const note = (group, label, message) => {
  if (problems[group].length < 200) problems[group].push(`${label}: ${message}`);
};

// ---- The cases ----
const MODES = ['none', 'solo', 'mockup'];
const VERDICTS = ['ship', 'fine', 'dud', 'odd', 'missing'];
const JUDGES = ['none', 'ready', 'said no', 'no answer', 'ready, same model'];
const CHECKS = ['pass', 'fail', 'none'];
const SCREENS = ['whole', 'broken'];
const NAMES = ['short', 'long', 'edge 94', 'edge 88', 'hidden', 'emoji', 'light'];
const LINEUPS = [undefined, '80% Sonnet-med, 20% Sonnet-max', 'Sonnet builds.  Muse judges. ', 'a\n\tb', 'x'.repeat(500), 'y'.repeat(LINEUP_MAX), 'z'.repeat(LINEUP_MAX + 1), 'all done, green light', '...', 42, '100x-solo: whole line pasted', 'bidi \u202e text', 'zero\u200bwidth', '\u{1F600}'.repeat(150), '\u{1F600}'.repeat(LINEUP_MAX), 'half \ud83d of an emoji', 'red\u200blight ahead', '\u200b100x-solo: pasted whole line', 'red\u2011light', 'a green\u2013light run'];
const LEDGERS = ['none', 'two models', 'light model'];
const SETTINGS = [{}, { overnight: true }, { grind: true }, { overnight: true, grind: true }];

// The two edge names make the judge-only words, or the solo words, exactly 100 characters long: "judge " and "all work by " take 6 and 12 of them.
const modelOf = (name) => (name === 'long' ? `Model-${'m'.repeat(300)}` : name === 'hidden' ? 'Model-\u202e-\u200bA' : name === 'light' ? 'Model-Green\u2011Light' : name === 'edge 94' ? `Model-${'e'.repeat(88)}` : name === 'emoji' ? `Model-${'\u{1F600}'.repeat(95)}` : name === 'edge 88' ? `Model-${'e'.repeat(82)}` : 'Model-A');

function entryOf({ mode, verdict, judge, checks, screen, name, lineup }) {
  const reviewed = judge !== 'none';
  const entry = verdict === 'missing' ? {} : { verdict };
  if (mode !== 'none') entry.mode = mode;
  entry.mustNotBreak = checks === 'none' ? [] : [{ kind: 'main-flow', status: checks }];
  if (screen === 'broken') entry.matrix = { totals: { broken: 3 }, viewports: 15 };
  entry.review = reviewed
    ? { status: 'reviewed', model: modelOf(name), rounds: { lastReady: judge === 'said no' ? false : judge === 'no answer' ? null : true }, ...(judge === 'ready, same model' ? { sameAsBuilder: true } : {}), ...(mode === 'solo' ? { solo: true } : {}) }
    : { status: 'unreviewed', note: 'no judge', model: modelOf(name) };
  if (lineup !== undefined) entry.lineup = lineup;
  return entry;
}

const HELPERS = { none: [], 'two models': [{ model: 'helper-model-one', runs: 2 }, { model: `helper-${'h'.repeat(300)}`, runs: 1 }], 'light model': [{ model: 'gpt\nRed - light', runs: 1 }] };

// The light is worked out from the run alone: `lightOf` takes the run and nothing else, so the helper ledger and the settings cannot reach it.
// A run of only the light group takes each of them once, and every other group takes them all.
const LIGHT_ONLY = only.size === 1 && only.has('light');

function* every() {
  for (const mode of MODES) for (const verdict of VERDICTS) for (const judge of JUDGES) for (const checks of CHECKS) for (const screen of SCREENS) for (const name of NAMES) for (const lineup of LINEUPS) yield { spec: { mode, verdict, judge, checks, screen, name, lineup }, ledger: LEDGERS[0], settings: SETTINGS[0] };
  if (LIGHT_ONLY) return;
  for (const mode of MODES) for (const judge of ['none', 'ready']) for (const name of NAMES) for (const lineup of LINEUPS) for (const ledger of LEDGERS) for (const settings of SETTINGS) yield { spec: { mode, verdict: 'ship', judge, checks: 'pass', screen: 'whole', name, lineup }, ledger, settings };
}

const deepFreeze = (value) => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const inner of Object.values(value)) deepFreeze(inner);
  }
  return value;
};
const reversed = (value) => (Array.isArray(value) ? value.map(reversed) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).reverse().map(([key, inner]) => [key, reversed(inner)])) : value);

// ---- The spec, from the rules ----
const specLight = ({ mode, verdict, judge, checks, screen }) => {
  const red = verdict === 'dud' || checks === 'fail' || judge === 'said no' || screen === 'broken';
  const green = verdict === 'ship' && mode !== 'mockup' && (judge === 'ready' || judge === 'ready, same model') && checks === 'pass' && screen === 'whole';
  return green ? 'green' : red ? 'red' : 'yellow';
};
const specMode = ({ mode }, { overnight, grind }) => (mode === 'solo' ? '100x-solo' : mode === 'mockup' ? '100x-mockup' : overnight ? '100x-overnight' : grind ? '100x-grind' : '100x');
const LIGHT_WORD = /\b(?:green|yellow|red) light\b/g;
// What the spec says a line never holds: controls, line breaks, zero-width marks, the marks that turn text around and half of an emoji left alone.
const LONE_HALF = '[\\ud800-\\udbff](?![\\udc00-\\udfff])|(?<![\\ud800-\\udbff])[\\udc00-\\udfff]';
const HIDDEN = new RegExp(`[\\u0000-\\u001f\\u007f-\\u009f\\u200b-\\u200f\\u2028-\\u202e\\u2060-\\u2064\\u2066-\\u2069\\ufeff]|${LONE_HALF}`);
const visible = (text) => text.replace(new RegExp(`(?:[\\s\\u0000-\\u001f\\u007f-\\u009f\\u200b-\\u200f\\u2028-\\u202e\\u2060-\\u2064\\u2066-\\u2069\\ufeff]|${LONE_HALF})+`, 'g'), ' ').trim();
// Characters as a reader counts them: an emoji is one.
const chars = (text) => [...text];
// A model name as the line should show it: on one line, and "unnamed model" when it holds a light word.
const specName = (model) => {
  const name = visible(model);
  return /\b(?:green|yellow|amber|red)[\s\-\u2010-\u2015\u2212]+light\b/i.test(name) ? 'unnamed model' : name;
};
// The lineup as the line should show it, written from the rules: text on one line, cut at the most, and nothing for a light, a whole line, dots or a non-text value.
const specShown = (lineup) => {
  if (typeof lineup !== 'string') return null;
  const line = visible(lineup);
  if (/\b(?:green|yellow|amber|red)[\s\-\u2010-\u2015\u2212]+light\b/i.test(line) || /^\s*100x(?:-[a-z]+)?\s*:/i.test(line)) return null;
  const shown = cutAt(line, LINEUP_MAX).replace(/[.\s]+$/, '');
  return shown || null;
};

const cutAt = (text, max) => (chars(text).length <= max ? text : `${chars(text).slice(0, max - 1).join('').trimEnd()}…`);
const specStaffing = (spec, ledger) => {
  if (spec.mode === 'solo') return 'single agent enforced';
  if (spec.mode === 'mockup') return 'one agent';
  const runs = HELPERS[ledger].reduce((sum, helper) => sum + helper.runs, 0);
  return runs === 0 ? 'no helpers' : `${runs} helper run${runs === 1 ? '' : 's'}`;
};
const specRecorded = (spec, ledger) => {
  const judge = spec.judge === 'none' ? '' : specName(modelOf(spec.name));
  if (spec.mode === 'solo') return cutAt(judge ? `all work by ${judge}` : 'model not recorded', 100);
  if (spec.mode === 'mockup') return 'models not recorded';
  const parts = [];
  if (judge) parts.push(`judge ${judge}`);
  if (HELPERS[ledger].length) parts.push(HELPERS[ledger].map((helper) => `${specName(helper.model)} x${helper.runs}`).join(', '));
  return cutAt(parts.join('; ') || 'models not recorded', 100);
};

// ---- The runs ----
for (const { spec, ledger, settings } of every()) {
  const label = `${spec.mode} ${spec.verdict} judge ${spec.judge} checks ${spec.checks} screen ${spec.screen} name ${spec.name} lineup ${JSON.stringify(spec.lineup)?.slice(0, 24)} helpers ${ledger} ${JSON.stringify(settings)}`;
  const entry = entryOf(spec);
  const facts = { helpers: HELPERS[ledger], ...settings };
  const before = JSON.stringify([entry, facts]);
  let line;
  let light;
  try {
    line = closingLine(deepFreeze(entry), deepFreeze(facts));
    light = lightOf(entry);
  } catch (error) {
    for (const group of Object.keys(problems)) note(group, label, `threw ${error.message}`);
    continue;
  }
  const colour = specLight(spec);

  if (wanted('light')) {
    cases.light += 1;
    if (!light.startsWith(`${colour} light`)) note('light', label, `the light is "${light}" and the rules say ${colour}`);
    if (!line.endsWith(light)) note('light', label, `the line does not end with its light "${light}"`);
    if (colour !== 'green' && /^green/.test(light)) note('light', label, `green for a run that has not earned it: "${light}"`);
    if (spec.verdict === 'dud' && !/^red/.test(light)) note('light', label, `a dud is not red: "${light}"`);
    // A dud with no trouble found (no failed check, no refusal, no broken screen) says why it is red in its own words.
    const trouble = spec.checks === 'fail' || spec.judge === 'said no' || spec.screen === 'broken';
    if (spec.verdict === 'dud' && !trouble && light !== 'red light: needs work') note('light', label, `a dud with no trouble found says "${light}"`);
    // A light from a judge that was the builder's own model says so, when it is a green or a plain "called fine". A light with a reason (a failed check, a refusal, no judge) says the reason, and no more.
    const judgedByBuilder = spec.judge !== 'none' && (spec.judge === 'ready, same model' || spec.mode === 'solo');
    const calledFine = colour === 'yellow' && spec.verdict === 'fine' && spec.checks === 'pass' && spec.screen === 'whole' && spec.mode !== 'mockup' && (spec.judge === 'ready' || spec.judge === 'ready, same model');
    const saysSelf = light.endsWith(', self-judged');
    if (saysSelf !== (judgedByBuilder && (colour === 'green' || calledFine))) note('light', label, `"self-judged" is ${saysSelf ? 'there' : 'missing'} in "${light}"`);
    if (/[\n]/.test(light) || !/^(?:green light(?:, self-judged)?|(?:yellow|red) light(?:: [a-z ]+?)?(?:, self-judged)?)$/.test(light)) note('light', label, `the light has an unexpected shape: "${light}"`);
  }

  if (wanted('shape')) {
    cases.shape += 1;
    const mode = specMode(spec, settings);
    if (typeof line !== 'string') note('shape', label, 'the line is not text');
    else {
      if (HIDDEN.test(line)) note('shape', label, 'the line holds a line break or a control code');
      if (chars(line).length >= 200) note('shape', label, `the line is ${chars(line).length} characters`);
      if (!line.startsWith(`${mode}: `)) note('shape', label, `the line does not start with "${mode}: ": ${line.slice(0, 40)}`);
      if ((line.match(LIGHT_WORD) ?? []).length !== 1) note('shape', label, `the line holds ${(line.match(LIGHT_WORD) ?? []).length} lights`);
      if (/undefined|NaN|\[object|\bnull\b/.test(line)) note('shape', label, `the line holds a stray word: ${line}`);
      const shown = specShown(spec.lineup);
      if (shown && !line.includes(`; ${shown}${shown.endsWith('…') ? '' : '.'} `)) note('shape', label, `the lineup "${shown.slice(0, 30)}" is not shown as written`);
      if (!shown && /; \. |; \.\.|;\s*\./.test(line)) note('shape', label, `an empty lineup left a gap: ${line}`);
      const refused = { 'all done, green light': 'all done', '100x-solo: whole line pasted': 'whole line pasted' }[spec.lineup];
      if (!shown && refused && line.includes(refused)) note('shape', label, `a lineup that holds a light or a whole line was shown: ${line}`);
    }
  }

  if (wanted('words')) {
    cases.words += 1;
    const said = specShown(spec.lineup) ?? specRecorded(spec, ledger);
    const want = `${specMode(spec, settings)}: ${specStaffing(spec, ledger)}; ${said}${said.endsWith('…') ? '' : '.'} ${light}`;
    if (line !== want) note('words', label, `the line is "${line.slice(0, 160)}" and the rules say "${want.slice(0, 160)}"`);
  }

  if (wanted('solo') && spec.mode === 'solo') {
    cases.solo += 1;
    if (!line.startsWith('100x-solo: single agent enforced; ')) note('solo', label, `a solo line does not say one agent: ${line}`);
    const middle = line.slice('100x-solo: single agent enforced; '.length);
    if (!specShown(spec.lineup) && /helper/i.test(middle)) note('solo', label, `the words 100x wrote for a solo run name a helper: ${line}`);
    if (!specShown(spec.lineup) && /helper-/.test(middle)) note('solo', label, `a solo line names a helper model from the ledger: ${line}`);
    if (!specShown(spec.lineup) && spec.judge !== 'none' && !middle.includes(`all work by ${chars(specName(modelOf(spec.name))).slice(0, 40).join('')}`)) note('solo', label, `a solo line does not name the one model: ${line}`);
    if (!specShown(spec.lineup) && spec.judge === 'none' && /Model-/.test(middle)) note('solo', label, `a solo run that no judge looked at names a model all the same: ${line}`);
    if (colour === 'green' && !line.endsWith(', self-judged')) note('solo', label, `a solo run that earned green does not say it judged itself: ${line}`);
  }

  if (wanted('pure')) {
    cases.pure += 1;
    if (JSON.stringify([entry, facts]) !== before) note('pure', label, 'building the line changed the run or the facts');
    if (closingLine(entry, facts) !== line) note('pure', label, 'the same run gave another line the second time');
    if (closingLine(reversed(entry), { ...reversed(facts), helpers: facts.helpers.map(reversed) }) !== line) note('pure', label, 'the order of the keys changed the line');
  }
}

// ---- The words ----
let failed = false;
for (const group of ['light', 'shape', 'words', 'solo', 'pure']) {
  if (!wanted(group)) continue;
  if (problems[group].length) {
    failed = true;
    for (const problem of problems[group].slice(0, 5)) console.log(`FAIL  ${group}. ${problem}`);
    if (problems[group].length > 5) console.log(`FAIL  ${group}. ${problems[group].length - 5} more cases`);
  } else {
    console.log(`pass  ${group}. ${cases[group]} cases checked, sampled`);
  }
}
process.exit(failed ? 1 : 0);
