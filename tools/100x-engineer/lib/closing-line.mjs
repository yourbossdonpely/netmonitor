import fs from 'node:fs';
import { load } from './config.mjs';
import { cutAt, modelName, shownLineup } from './lineup.mjs';
import { badgeWords, lookTone, worstReason } from './look-first.mjs';
import { mustNotBreakList } from './must-not-break.mjs';
import { section, stateFile } from './project.mjs';
import { helperModelsSince } from './spend.mjs';
import { plural } from './text.mjs';

// The last line of what `100x finish` prints, and so of the final message: the mode that ran, who worked, and a light.
//
//   100x-solo: single agent enforced; 80% Sonnet-med, 20% Sonnet-max. green light, self-judged
//
// The mode and the light are worked out from the run. The words after the semicolon are the agent's own (the `lineup` of run.json), shown as
// written, because 100x cannot see which model the chat runs on. With none written, the line names only what 100x recorded and no split.

const MODES = { solo: '100x-solo', mockup: '100x-mockup', overnight: '100x-overnight', grind: '100x-grind' };

// A solo run or a mockup says so in its run.json. An overnight or a grind run is known from the project file and the settings.
export function modeName(entry, { overnight, grind } = {}) {
  if (entry?.mode === 'solo' || entry?.mode === 'mockup') return MODES[entry.mode];
  if (overnight) return MODES.overnight;
  return grind ? MODES.grind : '100x';
}

const staffing = (entry, helpers) => {
  if (entry?.mode === 'solo') return 'single agent enforced';
  if (entry?.mode === 'mockup') return 'one agent';
  const runs = helpers.reduce((sum, row) => sum + row.runs, 0);
  return runs ? plural(runs, 'helper run') : 'no helpers';
};

// What 100x recorded, with no split it cannot know: the model that judged, and the models the helpers ran.
function recorded(entry, helpers) {
  const parts = [];
  const judge = entry?.review?.status === 'reviewed' && typeof entry.review.model === 'string' ? modelName(entry.review.model) : '';
  if (entry?.mode === 'solo') return judge ? `all work by ${judge}` : 'model not recorded';
  if (entry?.mode === 'mockup') return 'models not recorded';
  if (judge) parts.push(`judge ${judge}`);
  if (helpers.length) parts.push(helpers.map((row) => `${modelName(row.model)} x${row.runs}`).join(', '));
  return parts.join('; ') || 'models not recorded';
}

// The status, worked out from the run and never from the agent's words. Green is earned: a ship verdict that a judge looked at and did not
// refuse, with no failed or missing check, and not a mockup. A dud, a failed check, a judge that said no or a screen that broke is red.
// Everything else is yellow, with the reason after it. The reasons and the tone are the ones the report page shows for the run.
export function lightOf(run) {
  const entry = run ?? {};
  const kind = worstReason(entry);
  const self = entry.review?.status === 'reviewed' && (entry.review.sameAsBuilder || entry.mode === 'solo') ? ', self-judged' : '';
  const why = (words) => `: ${words.toLowerCase()}`;
  const found = kind && lookTone(entry, entry.matrix, mustNotBreakList(entry)) === 'bad';
  if (entry.verdict === 'dud') return `red light${found ? why(badgeWords(kind)) : ': needs work'}`;
  if (kind) return `${found ? 'red' : 'yellow'} light${why(badgeWords(kind))}`;
  if (entry.mode === 'mockup') return 'yellow light: nobody judged it';
  if (entry.verdict === 'fine') return `yellow light: called fine${self}`;
  if (entry.verdict !== 'ship') return 'yellow light: no clear verdict';
  return `green light${self}`;
}

// The line, from the run and the facts about it that the files hold: the helpers it started and whether it was an overnight or a grind run.
export function closingLine(entry, { helpers = [], overnight = false, grind = false } = {}) {
  const said = shownLineup(entry?.lineup)?.replace(/[.\s]+$/, '') || cutAt(recorded(entry, helpers), 100);
  const stop = said.endsWith('…') ? '' : '.';
  return `${modeName(entry, { overnight, grind })}: ${staffing(entry, helpers)}; ${said}${stop} ${lightOf(entry)}`;
}

// The line for a finished run in a project folder. A file that cannot be read counts as nothing there, so a line is always printed.
export function closingLineOf(root, entry) {
  let modifiers = '';
  let grind = false;
  let helpers = [];
  try {
    modifiers = section(fs.readFileSync(stateFile(root, 'project.md'), 'utf8'), 'Modifiers');
  } catch {
    // no project file
  }
  try {
    grind = load({ cwd: root }).effective.review.grind === true;
  } catch {
    // unreadable settings
  }
  try {
    helpers = helperModelsSince(root, Date.parse(entry?.startedAt));
  } catch {
    // no helper ledger
  }
  return closingLine(entry, { helpers, overnight: /\bMode:\s*overnight\b/i.test(modifiers), grind: grind || /\bGrind:\s*yes\b/i.test(modifiers) });
}
