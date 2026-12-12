import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { APPS, appsHere as tableAppsHere, canonical as tableId, ownDir } from './apps.mjs';
import { vendorDir } from './companions.mjs';
import { repoSkills } from './doctor.mjs';
import { CliError } from './errors.mjs';
import { launcherState, makeLink, usesLauncher, writeLauncher } from './links.mjs';
import { globalDir, REPO_ROOT, skillsDir } from './paths.mjs';
import { isWindows } from './proc.mjs';
import { skillHash } from './skill-hash.mjs';
import { MANIFEST, readManifest, staleLinks } from './install-record.mjs';
import { copyDir, inLauncherCache, removeCopy } from './package-copy.mjs';

export const UNSLOP_SKILLS = ['unslop-text'];

// The app table lives in lib/apps.mjs, one row per harness. These four names are the shape earlier versions of this file
// exported, and the doctor, the closing lines and the tests still read them, so they are derived here and not copied: a
// second copy of the folder table is how the installer and the documentation drift apart.
export const APP_SKILL_DIRS = Object.fromEntries(Object.entries(APPS).filter(([, app]) => app.own).map(([id, app]) => [id, app.own]));
export const APP_NAMES = Object.fromEntries(Object.entries(APPS).map(([id, app]) => [id, app.name]));
export const READS_AGENTS_SKILLS = new Set(Object.keys(APPS).filter((id) => APPS[id].agents));
export const appsHere = (home = os.homedir()) => tableAppsHere(home);

// The folder a repo copy goes into. One name, used by the copy, the record and the page that teaches it.
export const PROJECT_SKILLS = ['.agents', 'skills'];
export const projectSkillsDir = (dir = process.cwd()) => path.join(path.resolve(dir), ...PROJECT_SKILLS);
// The folder an app reads inside a repository, when it is not the shared one. `--project-apps` copies into these, because a
// Claude Code session opened on a checkout reads .claude/skills and never the home folder.
export const inRepoDir = (id, dir = process.cwd()) => {
  const repo = APPS[id]?.inRepo;
  return repo ? path.join(path.resolve(dir), ...repo) : null;
};
// The apps whose repository folder is not .agents/skills, which is every app a plain --project would miss.
export const inRepoElsewhere = () => Object.keys(APPS).filter((id) => APPS[id].inRepo && APPS[id].inRepo.join('/') !== PROJECT_SKILLS.join('/'));

// Windows paths differ by case and by a closing backslash that a junction keeps, and both name the same folder.
const sameFolderPath = (a, b) => (isWindows ? path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase() : path.resolve(a) === path.resolve(b));

const sha256 = (text) => crypto.createHash('sha256').update(text).digest('hex');
// The real path, and for a folder that is not there yet the real path of its nearest folder that is, so a plan names what the install will make.
const canonical = (p) => {
  if (fs.existsSync(p)) return fs.realpathSync.native(p);
  const parent = path.dirname(path.resolve(p));
  return parent === path.resolve(p) ? parent : path.join(canonical(parent), path.basename(p));
};
// What is at a recorded path: its stat, null when nothing is (missing, or a file stands above it), and undefined when it
// cannot be read (permissions), which is not the same as gone and must not drop a record.
const probe = (p) => {
  try {
    return fs.lstatSync(p);
  } catch (error) {
    return error.code === 'ENOENT' || error.code === 'ENOTDIR' ? null : undefined;
  }
};
const lstat = (p) => {
  try {
    return fs.lstatSync(p);
  } catch {
    return null;
  }
};

// `view` is where the files of `target` can be read now. They are the same place, except in a dry run before the copy exists.
// Every entry under a copy, nothing skipped: a metadata.json, a .git folder or a link someone added is an edit, and an edited copy is kept.
// Links are hashed by where they point, so a broken or looping one is counted rather than followed.
export function copyHash(dir) {
  const hash = crypto.createHash('sha256');
  const walk = (at, rel) => {
    for (const name of fs.readdirSync(at).sort()) {
      const full = path.join(at, name);
      const key = rel ? rel + '/' + name : name;
      const stat = fs.lstatSync(full);
      if (stat.isSymbolicLink()) hash.update('link\0' + key + '\0' + fs.readlinkSync(full) + '\0');
      else if (stat.isDirectory()) {
        hash.update('dir\0' + key + '\0');
        walk(full, key);
      } else if (stat.isFile()) {
        hash.update('file\0' + key + '\0' + stat.size + '\0');
        hash.update(fs.readFileSync(full));
      } else {
        // A pipe, socket or device is counted by its kind, never read: opening a pipe with no writer would hang.
        hash.update('other\0' + key + '\0' + stat.mode + '\0');
      }
    }
  };
  walk(dir, '');
  return 'sha256:' + hash.digest('hex');
}

export function linkStatus(linkPath, target, view = target) {
  // On Windows the 100x program is a launcher file, not a link, because only an .exe, .cmd or script is run by its name.
  if (usesLauncher(target)) return launcherState(linkPath, target);
  const stat = lstat(linkPath);
  if (!stat) return { state: 'missing' };
  if (!stat.isSymbolicLink()) {
    // `npx skills add` (skills.sh) installs a skill as a copy of its folder. That is an install, not something in the way.
    if (stat.isDirectory() && fs.existsSync(path.join(linkPath, 'SKILL.md')) && fs.existsSync(path.join(view, 'SKILL.md'))) return { state: 'copy', same: skillHash(linkPath) === skillHash(view) };
    return { state: 'blocked', current: stat.isDirectory() ? 'a real folder' : 'a real file' };
  }
  const current = fs.readlinkSync(linkPath);
  const resolved = path.resolve(path.dirname(linkPath), current);
  const same = canonical(linkPath) === canonical(target) || sameFolderPath(resolved, target);
  return { state: same ? 'ok' : 'elsewhere', current: resolved };
}

// Every id in the table, every folder given with --also-dir, and the shared folder. An app the table does not know is still
// reachable by naming its folder, and an id it does not know is refused with the ids that work.
export function resolveAlso(also, { home = os.homedir() } = {}) {
  const ids = [];
  for (const spelled of also) {
    if (spelled === 'all') {
      ids.push(...tableAppsHere(home).filter((id) => !ids.includes(id)));
      continue;
    }
    // An app id is lower case, and a reader who copies "Claude Code" off the page should not be refused for the capitals.
    const app = tableId(String(spelled).trim().toLowerCase());
    if (!APPS[app]) throw new CliError(`Unknown app "${app}". Name one of the ${Object.keys(APPS).length} apps in docs/harnesses.md (such as ${Object.keys(APPS).slice(0, 4).join(', ')}), pass --also all for every app whose folder is here, or name the folder itself with --also-dir.`);
    if (!APPS[app].own) throw new CliError(`"${app}" has no skills folder of its own; it reads ~/.agents/skills, which every install writes. Nothing to add with --also.`);
    ids.push(app);
  }
  return ids.map((app) => ownDir(app, home));
}

// The apps whose repository folder a --project copy also fills. Any app with a folder inside a repo is allowed, whether or not
// it has a home folder of its own, because eve and promptscript are project-only.
function resolveProjectApps(ids) {
  const out = [];
  const list = (ids ?? []).includes('all') ? inRepoElsewhere() : ids ?? [];
  for (const spelled of list) {
    const app = tableId(String(spelled).trim().toLowerCase());
    if (!APPS[app]) throw new CliError(`Unknown app "${app}". Name one of the ${Object.keys(APPS).length} apps in docs/harnesses.md, or use --also-dir.`);
    if (!APPS[app].inRepo) throw new CliError(`"${app}" names no folder inside a repository, so --project-apps cannot copy into it. Use --also-dir for a folder it reads.`);
    out.push(app);
  }
  return out;
}

function resolveOptions(options) {
  const repo = canonical(options.repo ?? REPO_ROOT);
  const home = path.resolve(options.home ?? globalDir());
  // Where the agent apps keep their folders. It is the user's home in every real run, and a test's sandbox home when the
  // command is given one, so a check never writes into the machine that runs it.
  const appHome = path.resolve(options.appHome ?? os.homedir());
  const alsoIds = resolveAlso(options.also ?? [], { home: appHome });
  // --project-apps without --project still means the current repository, because a folder inside a checkout is only useful there.
  const wanted = options.project === undefined || options.project === false ? (options.projectApps?.length ? true : false) : options.project;
  const project = wanted === false ? null : path.resolve(wanted === true ? process.cwd() : wanted);
  // A path to a file where a folder was meant is a mistake a person makes with a shell completion. Say so in words
  // instead of letting mkdir fail on it after part of the install is already written.
  if (project && fs.existsSync(project) && !fs.statSync(project).isDirectory()) {
    throw new CliError(`--project ${project} is a file, not a folder. Name the checkout to copy the skills into.`);
  }
  for (const dir of options.alsoDirs ?? []) {
    if (fs.existsSync(dir) && !fs.statSync(dir).isDirectory()) {
      throw new CliError(`--also-dir ${dir} is a file, not a folder. Name the folder an app reads its skills from.`);
    }
  }
  return {
    repo,
    // Where to read the package's files while making the plan, when the folder the links will point at is not there yet (a dry run of a copy).
    from: options.from ? canonical(options.from) : repo,
    madeDirs: options.madeDirs ?? [],
    home,
    appHome,
    skills: path.resolve(options.skills ?? skillsDir()),
    also: (options.also ?? []).filter((id) => id !== 'all').concat(options.also?.includes('all') ? tableAppsHere(appHome).filter((id) => !(options.also ?? []).includes(id)) : []),
    alsoPaths: alsoIds,
    alsoDirs: (options.alsoDirs ?? []).map((dir) => path.resolve(dir)),
    project,
    projectApps: resolveProjectApps(options.projectApps),
    binDir: options.binDir === false ? null : path.resolve(options.binDir ?? path.join(appHome, '.local', 'bin')),
    unslop: options.unslop === false ? null : { 'unslop-text': options.unslopText },
    force: Boolean(options.force),
    dryRun: Boolean(options.dryRun),
  };
}

function onPath(dir) {
  return (process.env.PATH ?? '').split(path.delimiter).some((entry) => entry && canonical(entry) === canonical(dir));
}

export function install(options = {}) {
  const o = resolveOptions(options);
  const manifestFile = path.join(o.home, MANIFEST);
  if (lstat(manifestFile)?.isSymbolicLink()) {
    const events = [{ kind: 'manifest', status: 'blocked', path: manifestFile, detail: 'is a symlink, so the install record would be written through it into another file. Remove the link and run again' }];
    return { ok: false, dryRun: o.dryRun, home: o.home, skills: o.skills, repo: o.repo, events };
  }
  const previous = readManifest(o.home);
  const manifest = { version: 1, repo: o.repo, installedAt: new Date().toISOString(), links: [], files: [], dirs: previous?.dirs ?? [], copies: [] };
  // The copy of the package that npx or --copy made, kept in the record so that uninstall takes it away. A later install from somewhere else keeps the record.
  const copyPath = copyDir(o.home);
  const copied = canonical(copyPath) === o.repo ? copyPath : previous?.package;
  if (copied) manifest.package = copied;
  for (const dir of o.madeDirs) if (!manifest.dirs.includes(dir)) manifest.dirs.push(dir);
  const events = [];
  let ok = true;

  const note = (kind, status, target, detail = '', how = 'symlink') => events.push({ kind, status, path: target, detail, ...(how === 'symlink' ? {} : { how }) });

  // Returns false when a file stands where the folder, or a folder above it, should be.
  function ensureDir(dir) {
    // A file where a skills folder should be is a thing to report, not a stack trace: the run must still finish, name it, and leave the file alone.
    for (let at = dir; ; at = path.dirname(at)) {
      if (fs.existsSync(at)) {
        if (fs.statSync(at).isDirectory()) break;
        note('dir', 'blocked', dir, (at === dir ? 'is a file' : at + ' is a file') + ', so the skills cannot be linked or copied into it. Move it aside and run again');
        return false;
      }
      if (path.dirname(at) === at) break;
    }
    if (fs.existsSync(dir)) return true;
    if (!o.dryRun) fs.mkdirSync(dir, { recursive: true });
    manifest.dirs = manifest.dirs.filter((d) => d !== dir).concat(dir);
    note('dir', o.dryRun ? 'would create' : 'created', dir);
    return true;
  }

  function link(linkPath, target, { core = true, view = target } = {}) {
    const status = linkStatus(linkPath, target, view);
    const previousRecord = previous?.links.find((l) => l.path === linkPath);
    if (status.state === 'ok') {
      manifest.links.push({ path: linkPath, target, ...(previousRecord?.replaced ? { replaced: previousRecord.replaced } : {}) });
      return note('link', 'unchanged', linkPath, target);
    }
    if (status.state === 'copy') return note('link', 'present', linkPath, status.same ? 'a copy of this skill, such as `npx skills add` makes, with the same files as this checkout' : 'a copy that differs from this checkout. Refresh it with `npx skills update -g`, or remove it and run again to link this checkout');
    if (status.state === 'blocked') {
      if (core) ok = false;
      return note('link', 'blocked', linkPath, `${status.current} is already there and was left alone`);
    }
    if (status.state === 'elsewhere' && !o.force) {
      if (core) ok = false;
      return note('link', 'conflict', linkPath, `already points to ${status.current}. Run again with --force to replace it`);
    }
    const launcher = usesLauncher(target);
    // A launcher that ran another 100x is overwritten, and there is no earlier link to give back on uninstall.
    // A link into npm's cache is an older npx install's, and giving it back on uninstall would give back a link that dangles once the cache is emptied.
    const replaced = status.state === 'elsewhere' && !launcher && !inLauncherCache(status.current) ? status.current : undefined;
    let how = launcher ? 'launcher' : 'symlink';
    if (!o.dryRun) {
      try {
        fs.mkdirSync(path.dirname(linkPath), { recursive: true });
      } catch (error) {
        if (core) ok = false;
        return note('link', 'blocked', linkPath, `cannot be linked into ${path.dirname(linkPath)}: ${error.code === 'ENOTDIR' ? 'a file is in the way' : error.message}. Move it aside and run again`);
      }
      if (status.state === 'elsewhere' && !launcher) fs.unlinkSync(linkPath);
      if (launcher) writeLauncher(linkPath, target);
      else how = makeLink(target, linkPath);
    }
    manifest.links.push({ path: linkPath, target, ...(replaced ? { replaced } : {}) });
    note('link', o.dryRun ? 'would link' : status.state === 'elsewhere' ? 'replaced' : 'created', linkPath, how === 'symlink' ? target : `${target}  (${how})`, how);
  }

  // The 100x program. On Windows that is two launchers, 100x.cmd for cmd and PowerShell and 100x for Git Bash, each running node on the CLI entry.
  function program(linkPath, unixTarget, opts) {
    if (!isWindows) return link(linkPath, unixTarget, opts);
    const entry = path.join(o.repo, 'bin', '100x.mjs');
    link(linkPath, entry, opts);
    return link(`${linkPath}.cmd`, entry, opts);
  }

  function file(filePath, content, { overwrite }) {
    if (lstat(filePath)?.isSymbolicLink()) return note('file', 'kept', filePath, 'is a symlink, so nothing is written through it');
    const exists = fs.existsSync(filePath);
    const wanted = sha256(content);
    const previousRecord = previous?.files.find((f) => f.path === filePath);
    if (exists) {
      const current = fs.readFileSync(filePath, 'utf8');
      if (current === content) {
        manifest.files.push({ path: filePath, sha256: wanted });
        return note('file', 'unchanged', filePath);
      }
      if (!overwrite) {
        if (previousRecord) manifest.files.push(previousRecord);
        return note('file', 'kept', filePath, 'already exists and was left alone');
      }
    }
    if (!o.dryRun) fs.writeFileSync(filePath, content);
    manifest.files.push({ path: filePath, sha256: wanted });
    note('file', o.dryRun ? 'would write' : exists ? 'updated' : 'created', filePath);
  }

  // A copy inside a repository, for the agents that read the checkout and not the home folder. It is a copy and not a link
  // because a repository is committed and opened on another machine, where a link into this one would dangle.
  // `view` is where the files can be read now: a dry run of a copy plans from this checkout, before ~/.100x/pkg exists.
  function copySkill(linkPath, target, view = target) {
    const status = linkStatus(linkPath, target, view);
    if (status.state === 'copy' && status.same) {
      // Only a copy this install made is recorded. An identical folder someone else put there (npx skills add, a teammate's commit)
      // is theirs, and recording it would let uninstall delete it.
      const mine = previous?.copies?.find((c) => c.path === linkPath);
      if (mine && mine.hash === copyHash(linkPath)) {
        manifest.copies.push({ ...mine, target });
        return note('copy', 'unchanged', linkPath, 'the same files as this checkout');
      }
      return note('copy', 'present', linkPath, 'the same files as this checkout, put there by something else, so uninstall leaves it');
    }
    if (status.state === 'copy' || status.state === 'blocked') {
      return note('copy', 'kept', linkPath, 'already holds a skill that differs from this checkout, so it was left alone. Remove it and run again to take this one');
    }
    if (status.state !== 'missing') return note('copy', 'kept', linkPath, 'is a link, and a repository needs the files themselves');
    if (!o.dryRun) fs.cpSync(target, linkPath, { recursive: true, dereference: true });
    // The record holds the hash of every file in the copy, metadata.json included, so uninstall can tell an untouched copy from an edited one.
    manifest.copies.push({ path: linkPath, target, hash: copyHash(o.dryRun ? view : linkPath) });
    note('copy', o.dryRun ? 'would copy' : 'copied', linkPath, target);
  }

  ensureDir(o.home);
  ensureDir(path.join(o.home, 'bin'));
  const skillDirs = [...new Set([o.skills, ...o.alsoPaths, ...o.alsoDirs])];
  for (const dir of skillDirs) ensureDir(dir);
  // Two spellings of one folder, as a symlink alias gives, are one folder. Linking through both records the same path twice, and the record
  // without the target it replaced lands last, so uninstall removes that one first and never puts the owner's own link back.
  const byFolder = new Map();
  for (const dir of skillDirs) if (!byFolder.has(canonical(dir))) byFolder.set(canonical(dir), dir);
  const linkDirs = [...byFolder.values()];

  program(path.join(o.home, 'bin', '100x'), path.join(o.repo, 'bin', '100x.mjs'));
  if (o.binDir) {
    ensureDir(o.binDir);
    program(path.join(o.binDir, '100x'), path.join(o.home, 'bin', '100x'), { core: false });
    if (!onPath(o.binDir)) note('path', 'hint', o.binDir, isWindows ? `is not on PATH. Add it in Windows Settings (search for "environment variables"), or call ${path.join(o.home, 'bin', '100x.cmd')}` : `is not on PATH. Add it, or call ${path.join(o.home, 'bin', '100x')}`);
  }

  file(path.join(o.home, 'repo'), `${o.repo}\n`, { overwrite: true });
  file(path.join(o.home, 'config.json'), '{}\n', { overwrite: false });
  const profileDefault = path.join(o.from, 'skills', '100x', 'references', 'profile.default.md');
  if (fs.existsSync(profileDefault)) file(path.join(o.home, 'profile.md'), fs.readFileSync(profileDefault, 'utf8'), { overwrite: false });

  for (const dir of linkDirs) for (const name of repoSkills(o.from)) link(path.join(dir, name), path.join(o.repo, 'skills', name), { core: dir === o.skills, view: path.join(o.from, 'skills', name) });

  if (o.project) {
    // The shared repository folder first, then the app folders that differ from it, so one command fills a checkout for
    // every agent that opens it.
    const dirs = [projectSkillsDir(o.project), ...o.projectApps.map((id) => inRepoDir(id, o.project))];
    for (const dir of [...new Set(dirs)]) {
      if (!ensureDir(dir)) {
        ok = false;
        continue;
      }
      for (const name of repoSkills(o.from)) copySkill(path.join(dir, name), path.join(o.repo, 'skills', name), path.join(o.from, 'skills', name));
      // The pinned unslop-text is a skill too, and a cloud agent has no home folder to link it from. A checkout that is not
      // here yet (a dry run of a copy) has no vendor/ to read either, so the copy waits for the real run.
      if (o.unslop) {
        for (const name of UNSLOP_SKILLS) {
          const source = o.unslop[name] ? path.join(path.resolve(o.unslop[name]), 'skills', name) : vendorDir(name, o.repo);
          const view = o.unslop[name] ? source : vendorDir(name, o.from);
          if (fs.existsSync(path.join(view, 'SKILL.md'))) copySkill(path.join(dir, name), source, view);
        }
      }
    }
  }

  // unslop-text comes pinned inside this repository (vendor/). A checkout you point at wins, and a link
  // you already made to your own copy is left alone unless --force asks for the pinned one.
  if (o.unslop) {
    for (const name of UNSLOP_SKILLS) {
      const explicit = o.unslop[name];
      const source = explicit ? path.join(path.resolve(explicit), 'skills', name) : vendorDir(name, o.repo);
      const view = explicit ? source : vendorDir(name, o.from);
      if (!fs.existsSync(path.join(view, 'SKILL.md'))) {
        note('link', 'missing', path.join(o.skills, name), explicit ? `${path.resolve(explicit)} has no skills/${name}/SKILL.md` : `vendor/${name} is missing from this checkout. Run node scripts/vendor-companions.mjs`);
        continue;
      }
      for (const dir of linkDirs) {
        const linkPath = path.join(dir, name);
        const status = linkStatus(linkPath, source, view);
        if (!explicit && !o.force && status.state === 'elsewhere' && fs.existsSync(path.join(status.current, 'SKILL.md'))) {
          note('link', 'kept', linkPath, `points to ${status.current}, a copy of ${name} you chose. Run again with --force to use the pinned one in vendor/`);
          continue;
        }
        link(linkPath, source, { core: false, view });
      }
    }
  }

  // A skill this repo no longer has (it was renamed, or it left vendor/) leaves a link that points at a folder which is gone. Take that
  // link out, and give back the link the owner had made before 100x replaced it.
  const currentTargets = new Set(manifest.links.map((l) => path.resolve(l.target)));
  for (const old of fs.existsSync(o.repo) ? staleLinks(previous, o.repo) : []) {
    const target = path.resolve(old.target);
    if (currentTargets.has(target)) continue;
    const restore = old.replaced && fs.existsSync(old.replaced) ? old.replaced : null;
    if (!o.dryRun) {
      fs.unlinkSync(old.path);
      if (restore) makeLink(restore, old.path);
    }
    note('link', o.dryRun ? 'would remove' : 'removed', old.path, `the skill it pointed at, ${target}, is no longer in this repo${restore ? `. Restored the link you had made, to ${restore}` : ''}`);
  }

  // A copy this install made last time and the run did not ask for again stays recorded, so uninstall can still take it away.
  for (const old of previous?.copies ?? []) {
    if (manifest.copies.some((c) => c.path === old.path)) continue;
    // Kept while the folder is there, even when the skill it copied has left this checkout: the copy is still this install's to remove.
    const stat = probe(old.path);
    if (stat === undefined || stat?.isDirectory()) manifest.copies.push(old);
  }

  const carried = (previous?.links ?? []).filter((l) => !manifest.links.some((m) => m.path === l.path) && linkStatus(l.path, l.target).state === 'ok');
  manifest.links.push(...carried);
  manifest.files = manifest.files.filter((f, i, all) => all.findIndex((g) => g.path === f.path) === i);
  if (!o.dryRun) fs.writeFileSync(path.join(o.home, MANIFEST), `${JSON.stringify(manifest, null, 2)}\n`);
  return { ok, dryRun: o.dryRun, home: o.home, skills: o.skills, repo: o.repo, appHome: o.appHome, project: o.project, also: o.also, projectApps: o.projectApps, events };
}

export function uninstall(options = {}) {
  const o = resolveOptions(options);
  const manifest = readManifest(o.home);
  const events = [];
  if (!manifest) return { ok: true, dryRun: o.dryRun, home: o.home, events: [{ kind: 'manifest', status: 'none', path: path.join(o.home, MANIFEST), detail: 'nothing to remove, this install is not recorded' }] };
  const note = (kind, status, target, detail = '') => events.push({ kind, status, path: target, detail });
  const removed = new Set();

  for (const record of [...manifest.links].reverse()) {
    const status = linkStatus(record.path, record.target);
    if (status.state === 'missing') {
      note('link', 'gone', record.path);
    } else if (status.state !== 'ok') {
      note('link', 'kept', record.path, 'was changed after the install and was left alone');
    } else {
      if (!o.dryRun) {
        fs.unlinkSync(record.path);
        if (record.replaced) makeLink(record.replaced, record.path);
      }
      if (!record.replaced) removed.add(record.path);
      note('link', o.dryRun ? 'would remove' : 'removed', record.path, record.replaced ? `restored the link to ${record.replaced}` : '');
    }
  }
  for (const record of (manifest.copies ?? []).reverse()) {
    const stat = probe(record.path);
    if (stat === undefined) {
      note('copy', 'kept', record.path, 'cannot be read, so it stays. Check its permissions and remove it by hand');
      continue;
    }
    if (!stat) {
      note('copy', 'gone', record.path);
      continue;
    }
    if (!stat.isDirectory()) {
      note('copy', 'kept', record.path, 'is no longer the folder this install copied, so it stays');
      continue;
    }
    if (record.hash && copyHash(record.path) !== record.hash) {
      note('copy', 'kept', record.path, 'you edited it after the install, so it stays. Remove the folder by hand when you no longer want it');
      continue;
    }
    if (!o.dryRun) fs.rmSync(record.path, { recursive: true, force: true });
    removed.add(record.path);
    note('copy', o.dryRun ? 'would remove' : 'removed', record.path, 'a copy this install made inside a repository');
  }
  for (const record of manifest.files) {
    if (!fs.existsSync(record.path)) {
      note('file', 'gone', record.path);
    } else if (sha256(fs.readFileSync(record.path, 'utf8')) !== record.sha256) {
      note('file', 'kept', record.path, 'you edited it, so it stays');
    } else {
      if (!o.dryRun) fs.unlinkSync(record.path);
      removed.add(record.path);
      note('file', o.dryRun ? 'would remove' : 'removed', record.path);
    }
  }
  if (manifest.package) {
    const copy = removeCopy({ recorded: manifest.package, home: o.home, dryRun: o.dryRun });
    events.push(copy);
    if (copy.status === 'removed' || copy.status === 'would remove') removed.add(copy.path);
  }
  if (!o.dryRun) fs.unlinkSync(path.join(o.home, MANIFEST));
  removed.add(path.join(o.home, MANIFEST));
  for (const dir of [...manifest.dirs].reverse()) {
    // Gone, or no longer a folder (a file stands there or above it): nothing of this install's to remove.
    if (!lstat(dir)?.isDirectory()) continue;
    const remaining = fs.readdirSync(dir).filter((name) => !removed.has(path.join(dir, name)));
    if (remaining.length) {
      note('dir', 'kept', dir, 'still holds your data or other tools');
      continue;
    }
    if (!o.dryRun) fs.rmdirSync(dir);
    removed.add(dir);
    note('dir', o.dryRun ? 'would remove' : 'removed', dir);
  }
  return { ok: true, dryRun: o.dryRun, home: o.home, events };
}
