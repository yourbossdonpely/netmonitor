import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { CliError } from '../errors.mjs';
import { findProjectRoot } from '../paths.mjs';
import { drift, driftNote } from '../engine-drift.mjs';
import { DEFAULTS, measure, progressWriter, readOptions, record, report, TIMEOUT, underFloor } from '../mutate.mjs';
import { mutateAll } from '../mutate-all.mjs';
import { addRow, amendRow, covering, gaps, KINDS, LEVELS, PROCEDURE, readHistory, readLedger, retireRow, rowState, runRow, syncRow, waive, writeLedger } from '../verify.mjs';

const usage = `
100x verify status
100x verify cover <path>...
100x verify gaps [--base <ref>]
100x verify add <id> --kind <kind> --property "<sentence>" --covers <paths> --command "<cmd>" --level <level>
100x verify run [<id>]
100x verify mutate <id> [--file <path>]... [--lines <from>-<to>] [--max <n>] [--seed <n>] [--jobs <n>] [--timeout <seconds>] [--edits <file>] [--min <percent>] [--replace-red] [--json] [--keep]
100x verify mutate --all [--max <n>] [--seed <n>] [--jobs <n>] [--timeout <seconds>] [--min <percent>] [--replace-red] [--json]
100x verify sync <id> --note "<what you read>"
100x verify amend <id> --evidence "<why the promise changed>" [--property ...] [--covers ...] [--command ...] [--level ...]
100x verify retire <id> --why "<why it no longer applies>"
100x verify waive <path>... --why "<why no property can be written>"
100x verify history [<id>]

Examples
  100x verify status                          Every row and its state. Exit 1 unless all hold
  100x verify mutate order                    Plant defects, count the ones caught, list the rest
  100x verify mutate order --lines 51-76      Plant defects on those lines only
  100x verify mutate --all --min 80           One report for every row. Exit 1 when a run catches under 80 percent
  100x verify mutate order --replace-red      Replace a hand-typed failing run

The ledger is in the project and in git. It travels with every branch.
  verify/ledger.tsv         one row per property: code, hash, command, level, result
  verify/history.tsv        every add, run, sync, amend, waive and retire. New lines go at the end
  verify/red/<id>.txt       the failing run on a seeded defect. A property that never failed proves nothing
  verify/mutation/<id>.txt  the report of the last mutate run
  verify/mutation/_all.txt  the report of the last mutate --all
kinds: ${KINDS.join(", ")}
levels: ${LEVELS.join(", ")}. A level says what the check really does.
run refuses exhaustive when the checker says BOUNDED.

mutate plants one defect at a time in a copy of the covered code.
It runs the command on each copy and counts the defects the check noticed.
It lists every defect the check missed.
The first defect caught goes to verify/red/<id>.txt. Its header binds it to the command.
A line goes to verify/history.tsv. The copies live in the temp folder. The project's own files stay as they are.
A copy holds the files git lists (tracked, and untracked but not ignored), with node_modules linked.
A check that reads a file that git ignores is red in the copy. The refusal says which files are left out.
  --file <path>     plant defects only in this covered file. Repeat it for more files.
                    The default is every covered JavaScript or TypeScript file outside tests and verify/.
                    --file also reaches a file the default leaves out
  --lines 10-40     only edits that start between these lines of the file. Use it when code and check share one file
  --max <n>         at most n defects, picked by --seed (default ${DEFAULTS.max}, seed ${DEFAULTS.seed}). One seed always picks the same defects
  --jobs <n>        n copies run at once (default ${DEFAULTS.jobs}). Raise it only if the command can run twice at once
  --timeout <s>     seconds a defect may run, from ${TIMEOUT.least} to ${TIMEOUT.most}. The default is three times the unmodified run plus five seconds, from 10 to ${TIMEOUT.most}.
                    A defect that runs past it counts as caught, and the report counts those beside the score. On a busy machine, raise it and read the count of timeouts
  --edits <file>    for another language: a JSON list of [{ "file", "find", "replace", "why" }]. Only those edits run. Each find text appears once
  --min <percent>   exit 1 when the check catches less than this share of defects. A defect that only ran out of time does not count toward it
  --replace-red     replace a hand-typed failing run with the first defect caught. Without it the file stays
  --json            print the counts and every defect as JSON
  --keep            keep the copies in the temp folder and say where they are, so that a defect can be run by hand. Delete the folder afterwards
  --all             measure every property and write one report. Properties with the same command, code and level are one run.
                    Not measured: waived properties, red checks, and properties with no JavaScript or TypeScript
mutate refuses to run when the check is red on the unmodified code.
A survivor is a gap, or an edit that changes nothing visible. Only a reader can tell which.
Edits are single and come from a fixed list. They read JavaScript and TypeScript only.

holds      green, the code is as last synced, a failing run on file
stale      the covered code changed after the last sync. Read the change, run, then sync
broken     the last run failed. Fix the code. If the promise changed on purpose, amend it with the evidence
unproven   green, but no failing run is on file
unchecked  never run

cover and gaps say which rule covers code. Code with no rule or waiver starts the procedure in 100x ref properties.
--root <folder> uses another project.
status and gaps exit 1, and cover exits 2, when something needs work.
`;

const rootOf = (values) => {
  if (values.root) return path.resolve(values.root);
  const found = findProjectRoot(process.cwd());
  if (found) return found;
  try {
    return execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: process.cwd(), stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  } catch {
    return process.cwd();
  }
};
const need = (result) => {
  if (result.errors?.length) throw new CliError(result.errors.join('. ') + '.' + (result.kept ? ` The copies are kept in ${result.kept}. Delete that folder when you are done with it.` : ''));
  return result;
};
// These take one property and no more. A second word is a mistake, such as a file that wanted --file, and it is said and not ignored.
const ONE_PROPERTY = new Set(['run', 'mutate', 'sync', 'amend', 'retire', 'history']);
const asRel = (root, file) => path.relative(root, path.resolve(process.cwd(), file)).split(path.sep).join('/');

export default {
  name: 'verify',
  summary: 'Keep the verified properties of the code in a ledger in the project, and say which rule covers a piece of code.',
  usage,
  async run(argv) {
    const { values, positionals } = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        root: { type: 'string' }, base: { type: 'string' }, kind: { type: 'string' }, property: { type: 'string' }, covers: { type: 'string' }, command: { type: 'string' }, level: { type: 'string' }, note: { type: 'string' }, evidence: { type: 'string' }, why: { type: 'string' },
        file: { type: 'string', multiple: true }, lines: { type: 'string' }, max: { type: 'string' }, seed: { type: 'string' }, jobs: { type: 'string' }, timeout: { type: 'string' }, edits: { type: 'string' }, min: { type: 'string' },
        'replace-red': { type: 'boolean' }, json: { type: 'boolean' }, keep: { type: 'boolean' }, all: { type: 'boolean' },
      },
    });
    const [sub, ...rest] = positionals;
    if (ONE_PROPERTY.has(sub) && rest.length > 1 && !values.all) throw new CliError(`100x verify ${sub} takes one property, and "${rest.slice(1).join(' ')}" came after ${rest[0]}. ${sub === 'mutate' ? 'Name the files to plant defects in with --file <path>. ' : ''}100x verify --help shows the options.`);
    const root = rootOf(values);
    const rows = readLedger(root);
    const find = (id) => { const row = rows.find((item) => item.id === id); if (!row) throw new CliError('no property called ' + id + '. 100x verify status lists them.'); return row; };

    if (sub === 'add') {
      if (!rest[0]) throw new CliError('Usage: 100x verify add <id> --kind <kind> --property "<sentence>" --covers <paths> --command "<cmd>" --level <level>');
      const { row } = need(addRow(root, { id: rest[0], kind: values.kind, property: values.property, covers: values.covers, command: values.command, level: values.level }));
      console.log('added ' + row.id + '. Next: 100x verify run ' + row.id + ', then 100x verify mutate ' + row.id + ' plants defects and keeps the first one the check catches as its failing run. A failing run saved by hand in verify/red/' + row.id + '.txt is accepted too, and named as typed by hand');
      return undefined;
    }
    if (sub === 'waive') {
      if (!rest.length) throw new CliError('Usage: 100x verify waive <path>... --why "<why no property can be written>"');
      const { added } = need(waive(root, rest.map((file) => asRel(root, file)), values.why));
      console.log(added.length ? 'waived ' + added.join(', ') : 'already waived');
      return undefined;
    }
    if (sub === 'run') {
      const list = rest[0] ? [find(rest[0])] : rows.filter((row) => row.kind !== 'waived');
      if (!list.length) throw new CliError('the ledger holds no property to run. Add one with 100x verify add.');
      let failed = 0;
      for (const row of list) {
        // The command comes from the ledger, a file in the project, like a script in package.json. Say what runs.
        console.log('$ ' + row.command);
        const result = runRow(root, row);
        console.log((result.ok ? 'pass' : 'FAIL') + '  ' + row.id + '. ' + row.kind + ', ' + row.level + ', ' + result.note);
        if (!result.ok) {
          failed += 1;
          console.log(result.output.trim().split('\n').slice(-15).map((line) => '    ' + line).join('\n'));
        }
      }
      writeLedger(root, rows);
      for (const row of list) {
        const { state, why } = rowState(root, row);
        if (state !== 'holds' && state !== 'broken') console.log('needs  ' + row.id + '. ' + state + '. ' + why);
      }
      process.exitCode = failed ? 1 : 0;
      return undefined;
    }
    if (sub === 'mutate') {
      if (values.all) {
        const done = await mutateAll(root, rows, values, rest);
        console.log(done.text);
        process.exitCode = done.code;
        return undefined;
      }
      if (!rest[0]) throw new CliError('Usage: 100x verify mutate <id> [--file <path>] [--lines <from>-<to>] [--max <n>] [--seed <n>] [--jobs <n>] [--timeout <seconds>] [--edits <file>] [--min <percent>] [--replace-red] [--json]. Or 100x verify mutate --all for every property. 100x verify --help says what each option does.');
      const row = find(rest[0]);
      const { lines, min, plan } = readOptions(values);
      if (values.edits && (values.file?.length || lines)) throw new CliError('--edits names its own files and places, so it does not take --file or --lines');
      const quiet = Boolean(values.json);
      const result = need(await measure(root, row, {
        ...plan, files: values.file ?? [], lines, editsFile: values.edits ?? null, keep: Boolean(values.keep),
        // The command is named as it is about to run, which a refused call never reaches.
        onStart: ({ command }) => { if (!quiet) console.log('$ ' + command); },
        onProgress: progressWriter({ quiet }),
      }));
      const saved = record(root, row, result, { replaceRed: Boolean(values['replace-red']) });
      if (quiet) {
        const { results, ...counts } = result;
        console.log(JSON.stringify({ ...counts, defects: results.map(({ output, ...item }) => item), written: saved.written, note: saved.redNote }, null, 2));
      } else {
        console.log(report(result, { replaced: `${saved.redNote}\nFull report: ${saved.written[0]}` }));
      }
      if (underFloor(result, min)) process.exitCode = 1;
      return undefined;
    }
    if (sub === 'sync') {
      const row = find(rest[0]);
      need(syncRow(root, row, values.note));
      writeLedger(root, rows);
      console.log('synced ' + row.id + ' to the code as it is now');
      return undefined;
    }
    if (sub === 'amend') {
      const row = find(rest[0]);
      need(amendRow(root, row, { property: values.property, covers: values.covers, command: values.command, level: values.level }, values.evidence));
      writeLedger(root, rows);
      console.log('amended ' + row.id + ', and it is unchecked until it runs again. The old wording is in verify/history.tsv');
      return undefined;
    }
    if (sub === 'retire') {
      need(retireRow(root, rest[0], values.why));
      console.log('retired ' + rest[0] + '. verify/history.tsv keeps the row');
      return undefined;
    }
    if (sub === 'history') {
      const list = readHistory(root).filter((row) => !rest[0] || row.id === rest[0]);
      console.log(list.length ? list.map((row) => [row.ts, row.id, row.event, row.commit, row.result, row.note].join('  ')).join('\n') : '(no history yet)');
      return undefined;
    }
    if (sub === 'cover' || sub === 'gaps') {
      const files = sub === 'cover' ? rest.map((file) => asRel(root, file)) : gaps(root, values.base).files;
      if (sub === 'cover' && !files.length) throw new CliError('Usage: 100x verify cover <path>...');
      let uncovered = 0;
      for (const file of files) {
        const hit = covering(rows, file);
        if (hit.length) console.log('covered  ' + file + '  by ' + hit.map((row) => row.id + (row.kind === 'waived' ? ' (waived)' : '')).join(', '));
        else { uncovered += 1; console.log('NO RULE  ' + file); }
      }
      if (sub === 'gaps' && !files.length) { const { base } = gaps(root, values.base); console.log(base ? 'No changed code since ' + base + '.' : 'No code files in the project.'); }
      if (uncovered) console.log('\n' + PROCEDURE);
      process.exitCode = uncovered ? (sub === 'cover' ? 2 : 1) : 0;
      return undefined;
    }
    if (sub === 'status' || sub === undefined) {
      if (!rows.length) { console.log('The ledger is empty. ' + PROCEDURE); process.exitCode = sub === 'status' ? 1 : 0; return undefined; }
      let needs = 0;
      const byHand = [];
      let holding = 0;
      for (const row of rows) {
        const { state, why, by } = rowState(root, row);
        if (state !== 'holds' && state !== 'waived') needs += 1;
        if (state === 'holds') { holding += 1; if (by === 'hand') byHand.push(row.id); }
        console.log(state.padEnd(9) + '  ' + row.id + '  ' + (row.kind === 'waived' ? 'waived' : row.kind + ', ' + row.level) + '  ' + (state === 'holds' || state === 'waived' ? row.property : why));
      }
      // A failing run typed by hand still counts. It is named, because nothing can tell it from a real one.
      if (byHand.length) console.log(`\nnote  ${byHand.length} of ${holding} holding propert${holding === 1 ? 'y rests' : 'ies rest'} on a failing run typed by hand, which nothing can tell from a real one: ${byHand.slice(0, 8).join(', ')}${byHand.length > 8 ? ` and ${byHand.length - 8} more` : ''}. 100x verify mutate <id> --replace-red replaces it with a failing run the tool made.`);
      // A check file that carries an older engine than the skill ships keeps its old behaviour. It is named so that the owner can choose to upgrade it.
      const older = driftNote(drift(root, rows));
      if (older) console.log('\n' + older);
      process.exitCode = needs ? 1 : 0;
      return undefined;
    }
    throw new CliError('unknown verify command "' + sub + '". Run `100x verify --help`.');
  },
};
