// The lineup is the one phrase of the closing line that the agent writes: who worked and in what rough split, such as "<model> builds, <model> judges".
// 100x cannot see which model the chat runs on, so this is the agent's own claim. It is shown as written, on one line.
// The mode and the light around it are not the agent's to write: the light is worked out from the run, so a phrase that holds one is refused.
export const LINEUP_MAX = 100;

// Characters a line never shows: controls and line breaks, zero-width marks, the marks that turn text around (a right-to-left override in a lineup
// would run on into the light that follows it) and half of an emoji pair left alone. Runs of them and of spaces become one space.
// The `u` flag makes the last range match only a lone half, never a whole emoji.
const HIDDEN = '\\u0000-\\u001f\\u007f-\\u009f\\u200b-\\u200f\\u2028-\\u202e\\u2060-\\u2064\\u2066-\\u2069\\ufeff\\ud800-\\udfff';
const HAS_HIDDEN = new RegExp(`[${HIDDEN}]`, 'u');
const RUNS = new RegExp(`[\\s${HIDDEN}]+`, 'gu');

// Text on one line with nothing in it that a reader cannot see.
export const oneLine = (text) => String(text).replace(RUNS, ' ').trim();

// How many characters a reader counts: an emoji is one, though it takes two units of a string.
const size = (text) => Array.from(text).length;

// The text cut to at most `max` characters, ending in an ellipsis when it was cut, and never through the middle of an emoji.
export function cutAt(text, max) {
  const chars = Array.from(text);
  return chars.length <= max ? text : `${chars.slice(0, max - 1).join('').trimEnd()}…`;
}

// Any dash counts as a space here, so "red\u2011light" is a light word too.
const LIGHT = /\b(?:green|yellow|amber|red)[\s\p{Pd}]+light\b/iu;

// A model name as the line shows it: on one line, and "unnamed model" when it holds a light word, because the line has one light and it is not the name's.
export const modelName = (text) => {
  const name = oneLine(text);
  return LIGHT.test(name) ? 'unnamed model' : name;
};

// A whole closing line pasted in, "100x-solo: single agent enforced; ...".
const WHOLE_LINE = /^\s*100x(?:-[a-z]+)?\s*:/i;

// What is wrong with a lineup, in words that say how to write it, or null when it is fine. `100x run set` refuses a lineup with a problem.
export function lineupProblem(text) {
  const how = 'It is who worked and the rough split, in your own words and only as far as you know it, for example "<model> builds, <model> judges" with the real names.';
  if (typeof text !== 'string' || text.trim() === '') return `lineup is empty. ${how}`;
  if (HAS_HIDDEN.test(text)) return `lineup is one line, with no line break, control code or hidden character. ${how}`;
  if (size(text.trim()) > LINEUP_MAX) return `lineup is ${size(text.trim())} characters, and ${LINEUP_MAX} is the most. ${how}`;
  if (LIGHT.test(text)) return `lineup is who worked, and 100x adds the light itself from the run, so leave out "green light", "yellow light" and "red light". ${how}`;
  if (WHOLE_LINE.test(text)) return `lineup is only the middle of the line, and 100x adds the mode and the light. ${how}`;
  return null;
}

// The lineup as the closing line shows it: on one line and cut at LINEUP_MAX, or null when there is none to show. A hand-edited run.json can
// hold what `100x run set` would have refused, so a phrase with a light or a whole line in it is not shown, and the line names what 100x recorded.
// The light and the whole line are looked for in the text as a reader will see it, after the hidden marks between words are gone.
export function shownLineup(text) {
  if (typeof text !== 'string') return null;
  const line = oneLine(text);
  if (!line || LIGHT.test(line) || WHOLE_LINE.test(line)) return null;
  return cutAt(line, LINEUP_MAX);
}
