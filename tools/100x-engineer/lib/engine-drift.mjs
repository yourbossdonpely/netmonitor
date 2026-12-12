import fs from 'node:fs';
import path from 'node:path';
import { REPO_ROOT } from './paths.mjs';
import { splitCovers, walk } from './verify.mjs';

// Which check files of a project carry an older copy of the property checker than the skill ships, so that 100x verify status can say so.
//
// A check file holds the model above a line that says ENGINE and a copy of the engine below it. The engine carries a number, `const ENGINE_VERSION`.
// A copy made before the number existed has none, and counts as version 1. An old copy keeps checking what it checked, so this is a note and never a failure.
//
// To remove it: delete this file, its import and the one `driftNote` call in lib/commands/verify.mjs, and its test.

// What each version added, in a sentence that fits after "engine N adds". The shipped version must have a line here, and a test fails when it has none.
export const CHANGES = {
  2: 'refusal styles (refuses), values:<step>, pinned:<step>, a way out that is a sentence, a limit on the states a missing guard opens, and a progress line for a long run',
};

const MARK = /^\/\/ ---- ENGINE\./m;
const VERSION = /^const ENGINE_VERSION = (\d+);/m;
const BIGGEST = 2 * 1024 * 1024;
const SCRIPT = /\.(?:mjs|cjs|js)$/;

export const shippedEngineFile = () => path.join(REPO_ROOT, 'skills', '100x', 'assets', 'property-checker.mjs');

// The version of the engine in a file, or null when the file holds none.
export function engineVersion(text) {
  const mark = MARK.exec(text);
  if (!mark) return null;
  const found = VERSION.exec(text.slice(mark.index));
  return found ? Number(found[1]) : 1;
}

// The script a command runs, as a path inside the project: the words of the command that end in .mjs, .cjs or .js.
function scriptsOf(root, command) {
  const out = [];
  for (const word of String(command ?? '').split(/\s+/)) {
    const name = word.replace(/^['"]|['"]$/g, '').replace(/^\.\//, '');
    if (!SCRIPT.test(name) || name.startsWith('-') || /[$*?<>|;&]/.test(name) || path.isAbsolute(name) || name.split('/').includes('..')) continue;
    if (fs.existsSync(path.join(root, name))) out.push(name);
  }
  return out;
}

// The check files of the ledger with an engine older than the shipped one: the files a property covers, and the script its command runs.
export function drift(root, rows) {
  let shipped = null;
  try { shipped = engineVersion(fs.readFileSync(shippedEngineFile(), 'utf8')); } catch { /* the skill is not beside this tool */ }
  if (shipped === null) return { shipped, older: [] };
  const seen = new Map();
  for (const row of rows) {
    if (row.kind === 'waived') continue;
    const files = [];
    for (const entry of splitCovers(row.covers)) walk(root, entry, files);
    files.push(...scriptsOf(root, row.command));
    for (const file of new Set(files)) {
      if (!SCRIPT.test(file)) continue;
      if (!seen.has(file)) {
        let version = null;
        try { if (fs.statSync(path.join(root, file)).size <= BIGGEST) version = engineVersion(fs.readFileSync(path.join(root, file), 'utf8')); } catch { /* unreadable, so no note */ }
        seen.set(file, { version, rows: [] });
      }
      seen.get(file).rows.push(row.id);
    }
  }
  const older = [...seen].filter(([, item]) => item.version !== null && item.version < shipped).map(([file, item]) => ({ file, version: item.version, rows: item.rows })).sort((a, b) => a.file.localeCompare(b.file));
  return { shipped, older };
}

export function driftNote({ shipped, older }) {
  if (!older.length) return null;
  const adds = Object.entries(CHANGES).filter(([version]) => Number(version) > Math.min(...older.map((item) => item.version))).map(([version, text]) => `Engine ${version} adds ${text}.`);
  const lines = older.slice(0, 6).map((item) => `  ${item.file}  engine ${item.version}  used by ${item.rows.slice(0, 3).join(', ')}${item.rows.length > 3 ? ` and ${item.rows.length - 3} more` : ''}`);
  return [
    `note  ${older.length} check file${older.length === 1 ? ' carries' : 's carry'} an older engine than the skill's property checker, which is engine ${shipped}. An old copy keeps checking what it checked.`,
    ...lines,
    ...(older.length > 6 ? [`  and ${older.length - 6} more`] : []),
    `${adds.join(' ')} To get them, copy everything below the line that says ENGINE from skills/100x/assets/property-checker.mjs into the file and run it. A big model can take minutes, and the progress lines on stderr say it is still going. Then read what the new checks say about the model. 100x ref properties explains each.`,
  ].join('\n');
}
