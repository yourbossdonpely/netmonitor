#!/usr/bin/env node
// Waits for CodeRabbit to finish reviewing the head commit of a pull request, and fails unless it did.
//
//   node scripts/coderabbit-gate.mjs --sha <head sha> [--repo owner/name] [--pr <number>] [--event <name>] [--timeout <s>] [--interval <s>]
//
// Reads GITHUB_TOKEN (needs `checks: read` and `pull-requests: read`), GITHUB_REPOSITORY, GITHUB_EVENT_NAME and GITHUB_API_URL.
//
// What a pass proves: the CodeRabbit GitHub app finished its review of this exact commit ("Finished", conclusion success) and has no open
// "changes requested" review on the pull request. It does not prove that the comments CodeRabbit wrote were read or fixed.
// What a pass does not accept: a check named CodeRabbit that another app made, a skipped or rate-limited review, a review that errored
// (set `fail_commit_status: true` in .coderabbit.yaml so an error is a failure), and no check at all after the timeout.
//
// The one exception: CodeRabbit will not review a pull request that a bot wrote unless a review seat is assigned to that bot, and a seat is
// not available on the plan this repository uses. So a pull request from dependabot[bot] whose changed files are all dependency files is let
// through with the check green, and the line it prints says that no review happened, lists the files, and leaves branch protection to ask for
// a person's approval. A pull request with any other author, or any other file, still fails.
//
// Exit 0: passed, or the event is not a pull request (nothing to wait for, and it says so). Exit 1: failed or timed out. Exit 3: bad usage.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { plain, wantsHelp } from './plain.mjs';

const APP = 'coderabbitai';
const BOT = 'coderabbitai[bot]';
const CHECK = 'CodeRabbit';
const BOT_AUTHOR = 'dependabot[bot]';
// The skip CodeRabbit writes when a bot wrote the pull request and has no seat. The check ends "skipped" and its title reads
// "Review skipped: bot user not eligible for review".
const SEAT_SKIP = /bot user not eligible for review|without an assigned CodeRabbit (?:review )?seat/i;

// A change is a dependency bump when every file it touches is one of these. A path that is not on the list means a person has to look.
const DEPENDENCY_FILES = [
  /^package\.json$/,
  /^package-lock\.json$/,
  /^\.github\/dependabot\.ya?ml$/,
  /^\.github\/workflows\/[\w.-]+\.ya?ml$/,
  /^\.clusterfuzzlite\/Dockerfile$/,
];

export function dependencyFilesOnly(files) {
  return Array.isArray(files) && files.length > 0 && files.every((file) => typeof file === 'string' && DEPENDENCY_FILES.some((pattern) => pattern.test(file)));
}

const shortList = (files) => (files.length > 5 ? `${files.slice(0, 5).join(', ')} and ${files.length - 5} more` : files.join(', '));

// Pure. `checkRuns` is the `check_runs` array of GET /commits/{sha}/check-runs, `reviews` the array of GET /pulls/{n}/reviews.
// `dependabot` is { author, files } when the pull request was read for the one exception, and null otherwise.
// Returns { state: 'passed' | 'waiting' | 'failed', reason }, plus `seatSkip: true` on the bot-seat skip and `unreviewed: true` when the
// exception let the commit through without a review.
export function judge({ checkRuns = [], reviews = [], dependabot = null }) {
  const named = checkRuns.filter((run) => run?.name === CHECK);
  const ours = named.filter((run) => run?.app?.slug === APP).sort((a, b) => (b.id ?? 0) - (a.id ?? 0));
  const run = ours[0];
  if (!run) {
    return { state: 'waiting', reason: named.length ? `a check named ${CHECK} exists but the ${APP} app did not make it, so it does not count` : `no ${CHECK} check on this commit yet` };
  }
  if (run.status !== 'completed') return { state: 'waiting', reason: `${CHECK} is ${run.status}` };
  const title = typeof run.output?.title === 'string' ? run.output.title.trim() : '';
  const summary = typeof run.output?.summary === 'string' ? run.output.summary : '';
  // The skip CodeRabbit writes when a bot wrote the pull request: the check ends "skipped", and the title reads
  // "Review skipped: bot user not eligible for review".
  const seat = SEAT_SKIP.test(`${title} ${summary}`);
  let blocking = false;
  for (const review of reviews) {
    if (review?.user?.login !== BOT) continue;
    if (review.state === 'CHANGES_REQUESTED') blocking = true;
    else if (review.state === 'APPROVED' || review.state === 'DISMISSED') blocking = false;
  }
  if (blocking) return { state: 'failed', reason: `${CHECK} has a "changes requested" review open on the pull request` };
  if (!seat) {
    if (run.conclusion !== 'success') return { state: 'failed', reason: `${CHECK} ended ${run.conclusion}${title ? ` ("${title}")` : ''}` };
    if (title.toLowerCase() !== 'finished') {
      return { state: 'failed', reason: `${CHECK} did not finish a review of this commit: its check says "${title || 'nothing'}". A skipped or rate-limited review is not a pass; run it again with a comment "@coderabbitai review"` };
    }
    return { state: 'passed', reason: `${CHECK} finished its review of this commit` };
  }
  if (run.conclusion === 'success' && title.toLowerCase() === 'finished') return { state: 'passed', reason: `${CHECK} finished its review of this commit` };
  if (!dependabot) {
    return { state: 'failed', seatSkip: true, reason: `${CHECK} skipped this commit: a bot wrote the pull request and no CodeRabbit seat is assigned to it. A skipped review is not a pass` };
  }
  if (dependabot.author !== BOT_AUTHOR) {
    return { state: 'failed', reason: `${CHECK} skipped this commit, and the exception is only for a pull request from ${BOT_AUTHOR}, not from "${dependabot.author || 'nobody'}"` };
  }
  if (!dependencyFilesOnly(dependabot.files)) {
    const files = Array.isArray(dependabot.files) ? dependabot.files : [];
    return { state: 'failed', reason: `${CHECK} skipped this commit, and the exception is only for a pull request whose every changed file is a dependency file. These are not: ${shortList(files.filter((file) => !dependencyFilesOnly([file]))) || 'none, it lists nothing'}. Have a person review it` };
  }
  return { state: 'passed', unreviewed: true, reason: `no review happened. ${CHECK} skips a pull request a bot wrote when no seat is assigned to it, so a person has to read the change; this one from ${BOT_AUTHOR} touches only dependency files (${shortList(dependabot.files)}), and branch protection still asks a person to approve it` };
}

// Polls until the verdict is not "waiting" or the time is up. `fetchImpl`, `sleep` and `now` are injectable so that tests need no clock.
export async function gate({ repo, sha, pr, token, apiUrl = 'https://api.github.com', fetchImpl = fetch, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), now = Date.now, timeoutMs = 900_000, intervalMs = 20_000, log = () => {} }) {
  const get = async (route) => {
    const response = await fetchImpl(`${apiUrl}${route}`, { headers: { accept: 'application/vnd.github+json', authorization: `Bearer ${token}`, 'x-github-api-version': '2022-11-28' }, signal: AbortSignal.timeout(20_000) });
    if (response.status === 422 && route.includes('/commits/')) throw new Error(`commit ${sha.slice(0, 7)} is not on GitHub (it answered 422). Has it been pushed?`);
    if (!response.ok) throw new Error(`${route} answered ${response.status}`);
    return response.json();
  };
  // GitHub lists 100 to a page, oldest first. A "changes requested" review on a later page must not be missed, so every page is read, and
  // a list that does not end within 20 pages is unreadable, which is a failure and never a pass.
  const getAll = async (route, pick) => {
    const items = [];
    for (let page = 1; page <= 20; page += 1) {
      const batch = pick(await get(`${route}${route.includes('?') ? '&' : '?'}per_page=100&page=${page}`));
      if (!Array.isArray(batch)) throw new Error(`${route} did not answer a list`);
      items.push(...batch);
      if (batch.length < 100) return items;
    }
    throw new Error(`${route} has more than 2000 entries`);
  };
  const deadline = now() + timeoutMs;
  let last = { state: 'waiting', reason: 'nothing was read yet' };
  let unreadable;
  for (;;) {
    try {
      const checkRuns = await getAll(`/repos/${repo}/commits/${sha}/check-runs`, (body) => body?.check_runs);
      const reviews = pr ? await getAll(`/repos/${repo}/pulls/${pr}/reviews`, (body) => body) : [];
      last = judge({ checkRuns, reviews });
      // The only time the pull request itself is read: to see who wrote it and what it touches, for the dependabot exception.
      if (last.seatSkip && pr) {
        const pull = await get(`/repos/${repo}/pulls/${pr}`);
        const files = await getAll(`/repos/${repo}/pulls/${pr}/files`, (body) => (Array.isArray(body) ? body.map((file) => file?.filename).filter(Boolean) : null));
        last = judge({ checkRuns, reviews, dependabot: { author: pull?.user?.login, files } });
      }
      unreadable = null;
    } catch (error) {
      unreadable = error.message;
    }
    if (!unreadable && last.state !== 'waiting') return last;
    if (now() + intervalMs > deadline) break;
    log(`waiting: ${unreadable ? `GitHub could not be read (${unreadable})` : last.reason}`);
    await sleep(intervalMs);
  }
  return { state: 'failed', reason: unreadable ? `GitHub could not be read: ${unreadable}` : `timed out waiting: ${last.reason}` };
}

const FLAGS = ['--sha', '--repo', '--pr', '--event', '--draft', '--timeout', '--interval'];

export function parseArgs(args, env = process.env) {
  const out = {};
  for (let at = 0; at < args.length; at += 2) {
    if (!FLAGS.includes(args[at])) throw new Error(`Unknown argument "${args[at]}". Flags: ${FLAGS.join(' ')}, each followed by a value.`);
    if (args[at + 1] === undefined || args[at + 1].startsWith('--')) throw new Error(`${args[at]} needs a value.`);
    out[args[at].slice(2)] = args[at + 1];
  }
  const repo = out.repo ?? env.GITHUB_REPOSITORY;
  const event = out.event ?? env.GITHUB_EVENT_NAME ?? 'pull_request';
  if (event === 'pull_request' || event === 'pull_request_target') {
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo ?? '')) throw new Error('--repo must be owner/name (or GITHUB_REPOSITORY).');
    if (!/^[0-9a-f]{40}$/.test(out.sha ?? '')) throw new Error('--sha must be the 40-character head commit of the pull request.');
  }
  const seconds = (name, fallback) => {
    if (out[name] === undefined) return fallback;
    const value = Number(out[name]);
    if (!Number.isFinite(value) || value < 0) throw new Error(`--${name} must be a number of seconds.`);
    return value;
  };
  const draftText = out.draft ?? env.PR_DRAFT ?? 'false';
  if (!['true', 'false', ''].includes(draftText)) throw new Error('--draft must be true or false.');
  return { repo, event, draft: draftText === 'true', sha: out.sha, pr: out.pr, timeoutMs: seconds('timeout', 900) * 1000, intervalMs: seconds('interval', 20) * 1000 };
}

export const USAGE = [
  'Usage: node scripts/coderabbit-gate.mjs --sha <head sha> [--repo owner/name] [--pr <number>] [--event <name>] [--draft true|false] [--timeout <s>] [--interval <s>]',
  '  Waits for the CodeRabbit app to finish reviewing the head commit of a pull request, and fails unless it did.',
  '  Reads GITHUB_TOKEN, GITHUB_REPOSITORY, GITHUB_EVENT_NAME and PR_DRAFT. A push or a draft is skipped, and it says that this is not a pass.',
  '  A pull request from dependabot[bot] that touches only dependency files passes without a review, because CodeRabbit has no seat for a bot;',
  '  the line it prints says that no review happened and lists the files.',
  'Exit 0 passed or skipped, 1 failed or timed out, 3 bad usage.',
].join('\n');

async function main(args) {
  if (wantsHelp(args)) {
    console.log(USAGE);
    return 0;
  }
  let flags;
  try {
    flags = parseArgs(args);
  } catch (error) {
    console.error(error.message);
    return 3;
  }
  const summary = (text) => process.env.GITHUB_STEP_SUMMARY && fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### CodeRabbit\n\n${text}\n`);
  if (flags.event !== 'pull_request' && flags.event !== 'pull_request_target') {
    const line = `SKIPPED: CodeRabbit reviews pull requests, and this run is a "${flags.event}", so there is nothing to wait for. This is not a pass.`;
    console.log(line);
    if (process.env.GITHUB_ACTIONS === 'true') console.log(`::notice title=CodeRabbit::${plain(line)}`);
    summary(`**${line}**`);
    return 0;
  }
  if (flags.draft) {
    const line = 'SKIPPED: this pull request is a draft, and .coderabbit.yaml does not review drafts, so there is nothing to wait for. Mark it ready for review and this check runs again. This is not a pass.';
    console.log(line);
    if (process.env.GITHUB_ACTIONS === 'true') console.log(`::notice title=CodeRabbit::${plain(line)}`);
    summary(`**${line}**`);
    return 0;
  }
  const token = process.env.GITHUB_TOKEN;
  if (!token) {
    console.error('GITHUB_TOKEN is not set, so GitHub cannot be read.');
    return 3;
  }
  const result = await gate({ repo: flags.repo, sha: flags.sha, pr: flags.pr, token, apiUrl: process.env.GITHUB_API_URL || undefined, timeoutMs: flags.timeoutMs, intervalMs: flags.intervalMs, log: (text) => console.log(plain(text)) });
  const label = result.state !== 'passed' ? 'FAIL' : result.unreviewed ? 'PASS (not reviewed)' : 'PASS';
  const line = plain(`${label}: ${result.reason}.`);
  console.log(line);
  if (result.state !== 'passed' && process.env.GITHUB_ACTIONS === 'true') console.log(`::error title=CodeRabbit::${plain(result.reason)}`);
  if (result.unreviewed && process.env.GITHUB_ACTIONS === 'true') console.log(`::warning title=CodeRabbit::${plain(line)}`);
  summary(`**${line}**`);
  return result.state === 'passed' ? 0 : 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exit(await main(process.argv.slice(2)));
