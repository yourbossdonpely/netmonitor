import { parseArgs } from 'node:util';
import { closingLineOf } from '../closing-line.mjs';
import { CliError } from '../errors.mjs';
import { paddedFacts } from '../fact-words.mjs';
import { finishRun, validateRun } from '../finish.mjs';
import { finishedMarker, readRun, requireRoot } from '../project.mjs';
import { chatSummary } from '../report.mjs';

const usage = `
100x finish [--check] [--json]
100x finish --show

Closes a run. Reads .100x/run.json and the Asks ledger in .100x/project.md, refuses to finish while anything
required is missing or an ask is still open, then copies the hero screenshot, writes the report as a page (.100x/REPORT.html) and as
markdown (.100x/REPORT.md), adds the run to the registry behind the report page (~/.100x/runs.jsonl) and prints the summary to send as the final message.
The last line it prints is the closing line: the mode, who worked and a light, as in "100x-solo: single agent enforced; <who worked>. green light, self-judged".
The mode and the light come from the run. The words in the middle are the \`lineup\` the agent wrote with \`100x run set lineup "<text>"\` (one line, 100 characters), or what 100x recorded.
--check validates only, and also reads the pitch, the moment, the reason for the verdict, the first steps and the next asks with the
writing tool, naming stock phrases as warnings. Exit code 1 when something blocks the finish.
--show prints the final message of a run that is already finished, once more, and writes nothing: the summary, the warnings as the check reads them now,
the pointer to the report and the closing line, built again from the run as it is saved now, so a fact set after the finish shows in it. It is for the one time your app asks for the reply again, and it is the only
way to say it again: a second \`100x finish\` checks and writes the whole run again. It refuses a run that is not finished, and it takes no other flag.
`;

// The message is the same lines whether finish prints it the first time or --show prints it again, so the two cannot drift apart.
function send(root, entry, summary, warnings, reminders = []) {
  console.log(summary);
  for (const warning of warnings) console.log(`warn  ${warning}`);
  for (const reminder of reminders) console.log(`note  ${reminder}`);
  console.log('It is on the report page with every finished run. Call `100x-report` to open that page.');
  console.log(closingLineOf(root, entry));
}

// A run is finished once `100x finish` wrote finished.json for the run that run.json holds. Nothing here writes a file.
function show(root) {
  const run = readRun(root);
  if (!finishedMarker(root, run)) throw new CliError('This run is not finished, so there is no final message to show. `100x finish --check` says what is left.');
  // The folder may have moved since, and the pointer to the report has to open the one that is here.
  const entry = { ...run, path: root };
  send(root, entry, chatSummary(entry), validateRun(root).warnings);
}

export default {
  name: 'finish',
  summary: 'Validate and close a run, write the report, register it for the report page.',
  usage,
  async run(argv) {
    const { values } = parseArgs({ args: argv, options: { check: { type: 'boolean' }, json: { type: 'boolean' }, show: { type: 'boolean' } } });
    const root = requireRoot();
    if (values.show) {
      if (values.check || values.json) throw new CliError('--show prints the final message of a finished run again, and takes no other flag.');
      return show(root);
    }
    if (values.check) {
      const { errors, warnings, run } = validateRun(root);
      if (run) warnings.push(...paddedFacts(run));
      if (run && !run.lineup) warnings.push('no lineup is written, so the closing line names only what 100x recorded and no split. Say who worked, in your own words and only as far as you know it, with `100x run set lineup "<the models and the rough split>"`.');
      for (const error of errors) console.log(`error ${error}`);
      for (const warning of warnings) console.log(`warn  ${warning}`);
      if (!errors.length) console.log('ready to finish');
      if (errors.length) process.exitCode = 1;
      return undefined;
    }
    let result;
    try {
      result = finishRun(root);
    } catch (error) {
      throw error instanceof CliError ? error : new CliError(error.message);
    }
    if (values.json) return console.log(JSON.stringify(result.entry, null, 2));
    send(root, result.entry, result.summary, result.warnings, result.reminders);
    return undefined;
  },
};
