// One page and one README section, both computed from lib/apps.mjs. A harness added to the table moves the page and the count, and
// test/harness-adaptation.test.mjs fails until the files on disk are written again.
//
//   node scripts/harnesses-docs.mjs            write docs/harnesses.md and the README section
//   node scripts/harnesses-docs.mjs --check    fail when either is out of date, writing nothing
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ALIASES, APPS, appIds, appName, callSource as callSourceUrl, callText, installable, isVendor, PORTABLE_KEYS, readsAgents, shownDir } from './apps.mjs';

// The apps whose folder inside a repository is the shared one, and the ones that read a folder of their own there.
const REPO_SHARED = '.agents/skills';
const repoShared = () => appIds().filter((id) => APPS[id].inRepo?.join('/') === REPO_SHARED);
const repoOwn = () => appIds().filter((id) => APPS[id].inRepo && APPS[id].inRepo.join('/') !== REPO_SHARED);
const noRepo = () => appIds().filter((id) => !APPS[id].inRepo);

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const PAGE = path.join(ROOT, 'docs', 'harnesses.md');
export const README = path.join(ROOT, 'README.md');
// The two markers the README section lives between. The section is written by this file and never edited in place.
export const START = '<!-- harnesses:start -->';
export const END = '<!-- harnesses:end -->';

export const total = () => installable().length;
export const ownCount = () => installable().filter((id) => !readsAgents(id)).length;
export const sharedCount = () => installable().filter((id) => readsAgents(id)).length;
export const vendorCount = () => installable().filter(isVendor).length;

const source = (id) => (isVendor(id) ? 'its own docs' : 'the shared table');
// The call column names the page that states the form, so a reader can check it and the page can be corrected.
const callSource = (id) => {
  const doc = callSourceUrl(id);
  return callText(id) ? '[' + callText(id) + '](' + doc + ')' : 'not stated by a source';
};
const cell = (text) => '`' + text + '`';
const row = (id) =>
  '| ' + appName(id) + ' (`' + id + '`) | ' + callSource(id) + ' | ' +
  (readsAgents(id) ? cell('~/.agents/skills') : cell(shownDir(id))) + ' | ' + source(id) + ' |';

// The page. Every count here is computed, and a test compares each one with the table.
export function renderPage() {
  // Alphabetical by the name a stranger reads, so finding Windsurf in a fifty-row table does not mean reading all fifty.
  const apps = installable().sort((a, b) => appName(a).localeCompare(appName(b)) || a.localeCompare(b));
  const own = apps.filter((id) => !readsAgents(id));
  const shared = apps.filter((id) => readsAgents(id));
  const lines = [];
  const push = (...next) => lines.push(...next);
  push(
    '# Harnesses',
    '',
    '100x is skill folders plus one command line tool, so it runs in any app that loads ' + cell('SKILL.md') + ' folders and can run shell commands.',
    'This page lists the ' + total() + ' apps this repo installs into. It is generated from ' + cell('lib/apps.mjs') + ', so a row cannot say one thing while the table says another.',
    '',
    'Every one of them is reached by ' + cell('100x install') + ': ' + sharedCount() + ' read ' + cell('~/.agents/skills') + ', which every install writes, and the other ' + own.length + ' take a link in their own folder with ' + cell('--also <id>') + ' or ' + cell('--also all') + '.',
    '',
    '## What compatibility means here',
    '',
    '- **The folder.** A skill is a folder with a ' + cell('SKILL.md') + ' in it. The app either reads the shared ' + cell('~/.agents/skills') + ' folder or its own, and the tables below say which.',
    '- **The call.** A skill starts with a slash (' + cell('/100x') + '), a dollar sign (' + cell('$100x') + '), an at sign (' + cell('@100x') + ') or the ' + cell('/skill:') + ' prefix that Pi uses. The Call column links the page that states the form, which is the app\'s own page where it states one and a published guide where it does not; where no source states one, the row says so instead of guessing.',
    '- **The format.** Every skill here is plain ' + cell('SKILL.md') + ': ' + cell('name') + ' and ' + cell('description') + ' in the front matter, a body under 500 lines, and the first 200 characters of the description carrying the words that make it fire. No harness-specific key, and no ' + cell('allowed-tools') + ', whose tool names differ from app to app and which some apps do not read.',
    '- **The tool.** The skills call ' + cell('100x') + ', which needs Node 22 or newer and git, and nothing an app injects. A judge or a helper is a separate process, so an app that cannot run commands cannot run 100x.',
    '',
    '### Front matter that does not travel',
    '',
    'A skill folder can carry keys that only some apps read. None of the skills here carries one, because a key an app ignores is a promise the skill breaks silently:',
    '',
    '| Key | Who reads it | Why it is not used here |',
    '|---|---|---|',
    ...PORTABLE_KEYS.map((row) => '| ' + cell(row.key) + ' | ' + row.read + ' | ' + row.why + ' |'),
    '',
    'The front matter these skills do carry is ' + ['name', 'description', 'license', 'compatibility', 'metadata'].map(cell).join(', ') + ', which every app in the tables reads.',
    '',
    '## How the install reaches an app',
    '',
    '| Route | What it does | For |',
    '|---|---|---|',
    '| ' + cell('100x install') + ' | Links every skill into ' + cell('~/.agents/skills') + ' | an app that reads the shared folder |',
    '| ' + cell('100x install --also <id>') + ' | Links them into that app\'s own folder too | an app that reads its own folder |',
    '| ' + cell('100x install --also all') + ' | Every app whose folder is on this machine | a machine with several apps |',
    '| ' + cell('100x install --also-dir <folder>') + ' | Any folder an app reads, by path | an app this table does not list |',
    '| ' + cell('100x install --project [<dir>]') + ' | Copies them into ' + cell('<dir>/.agents/skills') + ' | a cloud or sandboxed agent that reads the repository |',
    '| ' + cell('100x install --project --project-apps <id,...>') + ' | Copies them into the folder that app reads inside a repository, such as ' + cell('.claude/skills') + ' | an app opened on a checkout, whose repository folder is not the shared one |',
    '',
    'The ids are the ones in the tables below. ' + cell('100x install --dry-run') + ' prints what it would link where, and a machine with thirty app folders gets a closing line that names three and counts the rest.',
    '',
    '## Apps with their own skills folder',
    '',
    '| App | Call | Skills folder | Folder from |',
    '|---|---|---|---|',
    ...own.map(row),
    '',
    '## Apps that read ' + cell('~/.agents/skills'),
    '',
    'These need no flag: every install writes that folder, and the tool says at the end that it reaches them already.',
    '',
    '| App | Call | Skills folder | Folder from |',
    '|---|---|---|---|',
    ...shared.map(row),
    '',
    '## Project and cloud agents',
    '',
    'A cloud agent, a CI job or a container usually reads the repository and not the home folder. ' + cell('100x install --project [<dir>]') + ' copies every skill into ' + cell('<dir>/.agents/skills') + ', the folder the shared-agents standard names, and records each copy it made. ' + cell('100x install --uninstall') + ' removes the whole install, these copies with it, and leaves a copy you edited and a folder it did not make. A copy and not a link, because a repository is opened on other machines.',
    '',
    'Eve and PromptScript are project-only. Their row in the shared table has no global folder at all, so a project copy is the only way in: PromptScript reads ' + cell('.agents/skills') + ', which ' + cell('--project') + ' writes, and Eve reads ' + cell('agent/skills') + ', which ' + cell('--project --project-apps eve') + ' writes.',
    '',
    'The skills CLI names some of these apps differently from this table. ' + cell('--also') + ' takes either spelling, so ' + cell('--also claude-code') + ' and ' + cell('--also claude') + ' link the same folder. When a page you found names an app by its skills CLI id, one of these is the row: ' + Object.entries(ALIASES).map(([alias, id]) => cell(alias) + ' for ' + appName(id)).slice(0, 10).join(', ') + ', and the rest are in ' + cell('lib/apps.mjs') + '.',
    '',
    'A repository folder is the shared one for ' + repoShared().length + ' of them. The other ' + repoOwn().length + ' read a folder of their own inside a checkout, and ' + noRepo().length + ' name no repository folder at all. ' + cell('--project') + ' writes the shared folder; ' + cell('--project --project-apps <id,...>') + ' writes the folder that app reads as well, and ' + cell('--project-apps all') + ' writes every folder that is not the shared one.',
    '',
    '## What is not claimed',
    '',
    '- **Run here.** Cursor and Claude Code have had full 100x runs by the author. A folder on this machine proves the installer writes the right path, not that 100x was used inside the app. Where the folder comes from a document, the last column says which document.',
    '- **Every app version.** A folder can move between releases. This page was checked against the sources below on 9 December 2026. When a row looks wrong, that app\'s own page is the one to read.',
    '- **Windows and Linux.** Every path here is relative to the home folder, so the same path holds on each system. The link itself is the only app-specific part, and it already becomes a junction on Windows.',
    '',
    '## Sources',
    '',
    'The ' + vendorCount() + ' rows marked "its own docs" were read from that app\'s own page. The rest come from the shared table, checked against the compatibility matrix where it has a row. All of them were read on 9 December 2026:',
    '',
    '- https://raw.githubusercontent.com/vercel-labs/skills/main/docs/agents.md, the per-app folder table: every row not marked "its own docs"',
    '- https://agentskills.io/specification, the `SKILL.md` contract every row depends on',
    '- https://codylindley.github.io/ai-harness-engineering-compatibility-matrix/, which of the listed products read `.agents/skills`, `.claude/skills`, `.cursor/skills` and `.codex/skills`',
    '- https://raw.githubusercontent.com/google-gemini/gemini-cli/main/docs/cli/creating-skills.md, Gemini CLI and its `.agents/skills` alias',
    '- https://opencode.ai/docs/skills/, OpenCode and its compatibility folders',
    '',
  );
  return lines.join('\n');
}

// The README section, between the markers, in the same words the page uses.
export function renderSection() {
  const shared = installable().filter((id) => readsAgents(id) && APPS[id].call);
  const named = shared.slice(0, 6).map(appName);
  return [
    START,
    '## Works with your agent',
    '',
    '100x is a plain ' + cell('SKILL.md') + ' skill, so it runs wherever skills run. The install knows ' + total() + ' apps, from Claude Code, Cursor, Codex and Grok to Windsurf, Gemini CLI, GitHub Copilot and Qwen Code. One table in ' + cell('lib/apps.mjs') + ' holds each app folder and call form.',
    '',
    '- **' + sharedCount() + ' read ' + cell('~/.agents/skills') + '**, the shared folder: ' + named.join(', ') + ' and the rest. ' + cell('100x install') + ' writes it once and they all find the skills.',
    '- **The others have their own folder.** ' + cell('100x install --also <id>') + ' links one, and ' + cell('100x install --also all') + ' links every app whose folder is on this machine.',
    '- **A cloud or sandboxed agent** gets a copy inside the repository with ' + cell('100x install --project') + ', in ' + cell('<dir>/.agents/skills') + '. An app opened on a checkout that reads its own folder there takes ' + cell('--project --project-apps <id>') + '.',
    '',
    'Every row, its folder, its call form and where that came from: [docs/harnesses.md](docs/harnesses.md). A test compares that page with the table, so an app cannot be added to the code without the page moving.',
    END,
  ].join('\n');
}

// Reads the section back out of the README, or null when the markers are missing.
export function readSection(text) {
  const start = text.indexOf(START);
  const end = text.indexOf(END);
  if (start === -1 || end === -1 || end < start) return null;
  return text.slice(start, end + END.length);
}

// Counts written by hand in prose that no generator owns. Each one is named with the number it should hold, so a row added
// to the table fails here until the sentence is changed too.
export const COUNTS = [
  ['README.md', /which (\d{1,4}) apps read/, sharedCount, 'apps that read ~/.agents/skills'],
  ['docs/install.md', /(\d{1,4}) apps read that folder/, sharedCount, 'apps that read ~/.agents/skills'],
  ['docs/install.md', /The other (\d{1,4}) have a folder of their own/, ownCount, 'apps with a folder of their own'],
  // The compatibility line stamped into every SKILL.md, which agents read and the page never shows.
  ['lib/skill-meta.mjs', /the installer knows (\d{1,4}) of them/, () => appIds().length, 'apps the installer knows'],
];

// `read` is replaced in a test, which is how the check is shown to fail on a wrong number rather than only to pass.
export function countProblems(read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8')) {
  const problems = [];
  for (const [file, pattern, expected, what] of COUNTS) {
    let text;
    try {
      text = read(file);
    } catch {
      problems.push(file + ' cannot be read');
      continue;
    }
    const match = text.match(pattern);
    if (match === null) {
      problems.push(file + ' no longer states ' + what + ' where a test can read it');
      continue;
    }
    const found = Number(match[1]);
    if (found !== expected()) {
      problems.push(file + ' says ' + found + ' ' + what + ', and lib/apps.mjs has ' + expected());
    }
  }
  return problems;
}

export function check() {
  const problems = [];
  const page = fs.existsSync(PAGE) ? fs.readFileSync(PAGE, 'utf8') : null;
  if (page === null) problems.push(path.relative(ROOT, PAGE) + ' does not exist');
  else if (page !== renderPage()) problems.push(path.relative(ROOT, PAGE) + ' is out of date. Run: node scripts/harnesses-docs.mjs');
  const readme = fs.readFileSync(README, 'utf8');
  const section = readSection(readme);
  if (section === null) problems.push('README.md has no harnesses section. Run: node scripts/harnesses-docs.mjs');
  else if (section !== renderSection()) problems.push('the harnesses section in README.md is out of date. Run: node scripts/harnesses-docs.mjs');
  problems.push(...countProblems());
  return problems;
}

// The numbers in the prose sentences are the generator's to write and the words around them stay hand-written, so adding a row
// leaves a sentence that still reads right. Returns the files whose number moved.
export function fixCounts(read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8'), save = (file, text) => fs.writeFileSync(path.join(ROOT, file), text)) {
  const fixed = new Set();
  for (const [file, pattern, expected, what] of COUNTS) {
    let text;
    try {
      text = read(file);
    } catch {
      continue;
    }
    const match = text.match(pattern);
    if (match === null || Number(match[1]) === expected()) continue;
    save(file, text.replace(pattern, (all, number) => all.replace(String(number), String(expected()))));
    fixed.add(file + ' (' + what + ')');
  }
  return [...fixed];
}

export function write() {
  fs.writeFileSync(PAGE, renderPage());
  const readme = fs.readFileSync(README, 'utf8');
  const section = readSection(readme);
  if (section === null) throw new Error('README.md has no harnesses markers, so there is nowhere to write the section');
  fs.writeFileSync(README, readme.replace(section, renderSection()));
  fixCounts();
  return [PAGE, README];
}
