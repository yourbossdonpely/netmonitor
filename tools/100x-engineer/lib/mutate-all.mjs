import fs from 'node:fs';
import path from 'node:path';
import { CliError } from './errors.mjs';
import { byName, LIMIT, measure, progressWriter, readOptions, record, report, underFloor } from './mutate.mjs';
import { mutationFile, splitCovers } from './verify.mjs';

// 100x verify mutate --all. The measure of mutate.mjs for every property of the ledger, written as one report.
//
// Properties with the same command, the same covered code and the same level are one run, because the defects planted and what judges them are the same.
// The level is part of it because what counts as a failing run depends on it: a property at exhaustive fails on BOUNDED output, and one at sampled does not.
// Each of them still gets its own history line and its own failing run, so that no property rests on a file that belongs to another. A property
// that is waived, has no command, covers no JavaScript or TypeScript to edit, or has a check that is red as it stands is listed as not measured,
// with the reason, and the others are measured.
//
// To remove it: delete this file and its test, and in lib/commands/verify.mjs its import, the `all` option, the block that starts `if (values.all)`,
// and the lines of the help text that name --all.

const same = (row) => JSON.stringify([String(row.command).trim(), splitCovers(row.covers).sort(byName), row.level]);

// The properties that can be measured, grouped into runs, in the order of the ledger.
export function groupRows(rows) {
  const groups = new Map();
  for (const row of rows) {
    if (row.kind === 'waived' || !String(row.command ?? '').trim()) continue;
    const key = same(row);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  return [...groups.values()];
}

// onDone is called with each run as soon as it is measured, so that a caller can keep it before the next one starts.
export async function measureAll(root, rows, { onRun = () => {}, onDone = () => {}, ...options } = {}) {
  const groups = groupRows(rows);
  const runs = [];
  for (const [index, group] of groups.entries()) {
    onRun({ number: index + 1, of: groups.length, rows: group });
    const run = { rows: group, result: await measure(root, group[0], options) };
    await onDone(run);
    runs.push(run);
  }
  return { runs, waived: rows.filter((row) => row.kind === 'waived').map((row) => row.id), total: rows.length };
}

export const measured = (all) => all.runs.filter((run) => !run.result.errors?.length);
export const skipped = (all) => all.runs.filter((run) => run.result.errors?.length);

// A run that cannot be judged at all (the check is red as it stands) or that scored under the minimum asks for work. A row with no code to edit does not.
export function needsWork(all, min = null) {
  if (all.runs.some((run) => run.result.reason === 'red')) return true;
  return measured(all).some((run) => underFloor(run.result, min));
}

// Every property of a run gets its own report, history line and failing run. The first holds the full report, and the others point to it.
export function recordRun(root, { rows, result }, { replaceRed = false, now = new Date() } = {}) {
  const written = [];
  const kept = [];
  const [first] = rows;
  for (const row of rows) {
    const saved = record(root, row, result, { replaceRed, sharedWith: row === first ? null : first.id, now });
    written.push(...saved.written);
    if (saved.kept) kept.push(row.id);
  }
  return { written, kept };
}

// The whole report is written last. Its name has an underscore, which no property can have, so it never replaces one.
export function writeWhole(root, all, { kept = [] } = {}) {
  const file = mutationFile(root, '_all');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, reportAll(all, { kept }) + '\n');
  return path.relative(root, file).split(path.sep).join('/');
}

const NEXT_ALL = 'next. Read the survivors, the weakest check first. For each one that is a gap in the check, add a case that fails with that defect in, then run this again. --min <percent> makes a score under it exit 1.';
const names = (rows) => (rows.length <= 3 ? rows.map((row) => row.id).join(', ') : `${rows.slice(0, 2).map((row) => row.id).join(', ')} and ${rows.length - 2} more`);
const percent = (value) => `${Math.round(value * 1000) / 10}%`;
// The first sentence of why a run was not measured. A red check carries its last lines after it, which belong in the single-property message and not here.
const firstLine = (run) => String(run.result.errors[0]).split('\n')[0].replace(/ Its last lines:$/, '');

export function reportAll(all, { kept = [] } = {}) {
  const ran = measured(all);
  const stopped = skipped(all);
  const out = ['mutate --all'];
  const rowsRan = ran.reduce((sum, run) => sum + run.rows.length, 0);
  out.push(`${rowsRan} of ${all.total} properties measured in ${ran.length} run${ran.length === 1 ? '' : 's'}. Properties with the same command, the same covered code and the same level are one run.`);
  if (all.waived.length) out.push(`${all.waived.length} waived propert${all.waived.length === 1 ? 'y has' : 'ies have'} no code to measure.`);
  if (stopped.length) out.push(`${stopped.reduce((sum, run) => sum + run.rows.length, 0)} propert${stopped.length === 1 && stopped[0].rows.length === 1 ? 'y was' : 'ies were'} not measured. Each is listed below with the reason.`);

  if (ran.length) {
    // A defect that only ran out of time counts as caught. The table goes by the score without those, and shows both where they differ, so that a slow
    // machine cannot move a check down the table out of sight.
    const shown = (result) => (result.score === null ? 'none' : percent(result.score) + (result.timedOut ? ` (${percent(result.scoreWithoutTimeouts)} without ${result.timedOut} that ran out of time)` : ''));
    const table = ran.map((run) => ({ sort: run.result.scoreWithoutTimeouts ?? 2, score: shown(run.result), killed: String(run.result.killed), survived: String(run.result.survived), planted: String(run.result.planted), names: names(run.rows) }));
    table.sort((one, other) => one.sort - other.sort);
    const head = { score: 'score', killed: 'killed', survived: 'survived', planted: 'planted', names: 'properties' };
    const width = (key) => Math.max(head[key].length, ...table.map((item) => item[key].length));
    const line = (item) => ['score', 'killed', 'survived', 'planted'].map((key) => item[key].padStart(width(key))).join('  ') + '  ' + item.names;
    out.push('', 'From the weakest check to the strongest.', line(head), ...table.map(line));
  }

  ran.forEach((run, number) => {
    out.push('', `run ${number + 1} of ${ran.length}. ${run.rows.length} propert${run.rows.length === 1 ? 'y' : 'ies'}: ${run.rows.map((row) => row.id).join(', ')}`, `$ ${run.rows[0].command}`, report(run.result, { title: `mutate ${run.rows[0].id}`, limit: false, next: false }));
  });
  if (ran.some((run) => run.result.survived)) out.push('', NEXT_ALL);

  if (stopped.length) {
    out.push('', 'not measured');
    for (const run of stopped) out.push(`  ${run.rows.map((row) => row.id).join(', ')}. ${firstLine(run)}`);
    if (stopped.some((run) => run.result.reason === 'no-code')) out.push('', 'A property with no code to edit is measured on its own: 100x verify mutate <property> --edits <file>. --all takes no --edits and no --file.');
  }
  if (kept.length) out.push('', `${kept.length} failing run${kept.length === 1 ? '' : 's'} typed by hand ${kept.length === 1 ? 'was' : 'were'} kept: ${kept.slice(0, 8).join(', ')}${kept.length > 8 ? ` and ${kept.length - 8} more` : ''}. Add --replace-red to replace them with the first defect each run caught.`);
  out.push('', LIMIT);
  return out.join('\n');
}

export function allAsJson(all, saved) {
  return {
    properties: all.total,
    waived: all.waived,
    runs: all.runs.map(({ rows, result }) => {
      if (result.errors?.length) return { rows: rows.map((row) => row.id), command: rows[0].command, notMeasured: result.errors[0].split('\n')[0].replace(/ Its last lines:$/, ''), reason: result.reason ?? null };
      const { results, errors, ...counts } = result;
      return { rows: rows.map((row) => row.id), ...counts, defects: results.map(({ output, ...item }) => item) };
    }),
    written: saved.written,
    typedByHand: saved.kept,
  };
}

// The command: measure every property, write what was found, and say it. Returns the text to print and the exit code.
export async function mutateAll(root, rows, values, rest) {
  if (rest.length || values.file?.length || values.lines !== undefined || values.edits || values.keep) throw new CliError('--all measures every property as the ledger covers it, so it takes no property id and none of --file, --lines, --edits and --keep. To use them, name one property: 100x verify mutate <id> --lines 3-9.');
  const { min, plan } = readOptions(values);
  const quiet = Boolean(values.json);
  const written = [];
  const kept = [];
  const all = await measureAll(root, rows, {
    ...plan,
    // Each run is kept as soon as it is measured, so an interrupted or failed run of many loses only the one it was in. What it printed for each defect is
    // not needed after that, and a long ledger would hold it all.
    onDone: (run) => {
      if (run.result.errors?.length) return;
      const saved = recordRun(root, run, { replaceRed: Boolean(values['replace-red']) });
      written.push(...saved.written);
      kept.push(...saved.kept);
      for (const item of run.result.results) item.output = '';
    },
    onProgress: progressWriter({ quiet }),
    onRun: ({ number, of, rows: group }) => { if (!quiet) process.stderr.write(`measuring ${number} of ${of}: ${group.map((row) => row.id).join(', ')}\n`); },
    // The command is named as it is about to run, which a property with no code to edit never reaches.
    onStart: ({ command }) => { if (!quiet) console.log('$ ' + command); },
  });
  if (!all.runs.length) throw new CliError('the ledger holds no property with a command to measure. Add one with 100x verify add.');
  written.push(writeWhole(root, all, { kept }));
  const saved = { written, kept };
  const text = quiet ? JSON.stringify(allAsJson(all, saved), null, 2) : `${reportAll(all, saved)}\n\nThe whole report is in ${written.at(-1)}.`;
  return { text, code: needsWork(all, min) ? 1 : 0 };
}
