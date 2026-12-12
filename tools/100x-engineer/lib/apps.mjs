import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Every coding agent harness that loads a `skills/<name>/SKILL.md` folder is in this one table. The installer, the closing
// lines, the compatibility page, the docs check and the tests all read it, so no page can name a folder the installer does
// not write, and no folder can be written that no page names.
//
// `own` is the app's own skills folder, relative to the home folder. `null` means the app has no global folder of its own
// and reads the shared `~/.agents/skills` folder, or a folder inside the repository only (`project`).
// `agents` says the app reads that shared folder, which every install writes, so a default install already reaches it.
// `call` is how a person invokes a skill there: `slash` for /100x, `dollar` for $100x, `skill` for Pi's /skill:100x,
// `at` for @100x, and `null` when no source here states one. Nothing is guessed into this column: every row with a call
// form carries the `callDoc` page that states it, and a null row prints as unstated rather than as a guess.
// `source` is where the folder came from, and it is not decoration. `vendor` means the app's own documentation or help
// page names that folder. `table` means the folder is from the skills CLI agent table
// (https://github.com/vercel-labs/skills/blob/main/docs/agents.md) and no vendor page was read for this repository. The
// compatibility page prints which is which, because a documented path and a tested one are different claims.
export const APPS = {
  claude: { name: 'Claude Code', own: ['.claude', 'skills'], agents: false, call: 'slash', source: 'vendor', callDoc: 'https://code.claude.com/docs/en/skills', inRepo: ['.claude', 'skills'] },
  codex: { name: 'Codex', own: ['.codex', 'skills'], agents: true, call: 'dollar', source: 'vendor', callDoc: 'https://learn.chatgpt.com/docs/build-skills', inRepo: ['.agents', 'skills'] },
  cursor: { name: 'Cursor', own: ['.cursor', 'skills'], agents: true, call: 'slash', source: 'vendor', callDoc: 'https://cubic.dev/blog/cursor-skills', inRepo: ['.agents', 'skills'] },
  grok: { name: 'Grok', own: ['.grok', 'skills'], agents: true, call: 'slash', source: 'table', callDoc: 'https://docs.grok.com/build/features/skills-plugins-marketplaces', inRepo: ['.grok', 'skills'] },
  opencode: { name: 'OpenCode', own: ['.config', 'opencode', 'skills'], agents: true, call: 'at', source: 'vendor', callDoc: 'https://opencode.ai/docs/skills/', inRepo: ['.agents', 'skills'] },
  pi: { name: 'Pi', own: ['.pi', 'agent', 'skills'], agents: true, call: 'skill', source: 'table', callDoc: 'https://github.com/badlogic/pi-mono/blob/main/packages/coding-agent/docs/skills.md', inRepo: ['.agents', 'skills'] },
  gemini: { name: 'Gemini CLI', own: ['.gemini', 'skills'], agents: true, call: 'slash', source: 'vendor', callDoc: 'https://github.com/google-gemini/gemini-cli/blob/main/docs/cli/skills.md', inRepo: ['.agents', 'skills'] },
  copilot: { name: 'GitHub Copilot', own: ['.copilot', 'skills'], agents: true, call: 'slash', source: 'vendor', callDoc: 'https://github.com/github/awesome-copilot/blob/main/website/src/content/docs/learning-hub/creating-effective-skills.md', inRepo: ['.agents', 'skills'] },
  windsurf: { name: 'Windsurf', own: ['.codeium', 'windsurf', 'skills'], agents: true, call: 'at', source: 'table', callDoc: 'https://docs.windsurf.com/de/windsurf/cascade/skills', inRepo: ['.windsurf', 'skills'] },
  amp: { name: 'Amp, Replit and Universal', own: ['.config', 'agents', 'skills'], agents: false, call: null, source: 'table', inRepo: ['.agents', 'skills'] },
  antigravity: { name: 'Antigravity', own: ['.gemini', 'config', 'skills'], agents: false, call: null, source: 'table', inRepo: ['.agents', 'skills'] },
  qwen: { name: 'Qwen Code', own: ['.qwen', 'skills'], agents: true, call: 'slash', source: 'table', callDoc: 'https://github.com/QwenLM/qwen-code/blob/main/docs/users/features/skills.md', inRepo: ['.qwen', 'skills'] },
  kiro: { name: 'Kiro CLI', own: ['.kiro', 'skills'], agents: true, call: 'slash', source: 'table', callDoc: 'https://kiro.dev/docs/skills/', inRepo: ['.kiro', 'skills'] },
  junie: { name: 'Junie', own: ['.junie', 'skills'], agents: false, call: null, source: 'table', inRepo: ['.junie', 'skills'] },
  roo: { name: 'Roo Code', own: ['.roo', 'skills'], agents: false, call: null, source: 'table', inRepo: ['.roo', 'skills'] },
  kilo: { name: 'Kilo Code', own: ['.kilo', 'skills'], agents: true, call: null, source: 'table', inRepo: ['.agents', 'skills'] },
  continue: { name: 'Continue', own: ['.continue', 'skills'], agents: false, call: null, source: 'table', inRepo: ['.continue', 'skills'] },
  droid: { name: 'Droid', own: ['.factory', 'skills'], agents: true, call: null, source: 'table', inRepo: ['.agents', 'skills'] },
  goose: { name: 'Goose', own: ['.config', 'goose', 'skills'], agents: true, call: 'name', source: 'table', callDoc: 'https://github.com/block/goose/blob/main/documentation/docs/guides/context-engineering/using-skills.md', inRepo: ['.goose', 'skills'] },
  openhands: { name: 'OpenHands', own: ['.openhands', 'skills'], agents: false, call: null, source: 'table', inRepo: ['.openhands', 'skills'] },
  crush: { name: 'Crush', own: ['.config', 'crush', 'skills'], agents: false, call: null, source: 'table', inRepo: ['.crush', 'skills'] },
  aider: { name: 'AiderDesk', own: ['.aider-desk', 'skills'], agents: false, call: null, source: 'table', inRepo: ['.aider-desk', 'skills'] },
  augment: { name: 'Augment', own: ['.augment', 'skills'], agents: true, call: 'skill', source: 'vendor', callDoc: 'https://docs.augmentcode.com/cli/skills',  inRepo: ['.augment', 'skills'] },
  trae: { name: 'Trae', own: ['.trae', 'skills'], agents: false, call: null, source: 'table', inRepo: ['.trae', 'skills'] },
  traecn: { name: 'Trae CN', own: ['.trae-cn', 'skills'], agents: false, call: null, source: 'table', inRepo: ['.trae', 'skills'] },
  zencoder: { name: 'Zencoder and Zenflow', own: ['.zencoder', 'skills'], agents: true, call: null, source: 'table', inRepo: ['.zencoder', 'skills'] },
  codebuddy: { name: 'CodeBuddy', own: ['.codebuddy', 'skills'], agents: false, call: null, source: 'table', inRepo: ['.codebuddy', 'skills'] },
  openclaw: { name: 'OpenClaw', own: ['.openclaw', 'skills'], agents: false, call: null, source: 'table', inRepo: ['skills'] },
  tabnine: { name: 'Tabnine CLI', own: ['.tabnine', 'agent', 'skills'], agents: false, call: null, source: 'table', inRepo: ['.tabnine', 'agent', 'skills'] },
  qoder: { name: 'Qoder', own: ['.qoder', 'skills'], agents: false, call: null, source: 'table', inRepo: ['.qoder', 'skills'] },
  qodercn: { name: 'Qoder CN', own: ['.qoder-cn', 'skills'], agents: false, call: null, source: 'table', inRepo: ['.qoder', 'skills'] },
  commandcode: { name: 'Command Code', own: ['.commandcode', 'skills'], agents: false, call: null, source: 'table', inRepo: ['.commandcode', 'skills'] },
  astrbot: { name: 'AstrBot', own: ['.astrbot', 'data', 'skills'], agents: false, call: null, source: 'table', inRepo: ['data', 'skills'] },
  autohand: { name: 'Autohand Code', own: ['.autohand', 'skills'], agents: false, call: null, source: 'table', inRepo: ['.autohand', 'skills'] },
  bob: { name: 'Bob', own: ['.bob', 'skills'], agents: false, call: null, source: 'table', inRepo: ['.bob', 'skills'] },
  codearts: { name: 'CodeArts Agent', own: ['.codeartsdoer', 'skills'], agents: false, call: null, source: 'table', inRepo: ['.codeartsdoer', 'skills'] },
  codemaker: { name: 'Codemaker', own: ['.codemaker', 'skills'], agents: false, call: null, source: 'table', inRepo: ['.codemaker', 'skills'] },
  codestudio: { name: 'Code Studio', own: ['.codestudio', 'skills'], agents: false, call: null, source: 'table', inRepo: ['.codestudio', 'skills'] },
  cortex: { name: 'Cortex', own: ['.snowflake', 'cortex', 'skills'], agents: false, call: null, source: 'table', inRepo: ['.cortex', 'skills'] },
  deepagents: { name: 'Deep Agents', own: ['.deepagents', 'agent', 'skills'], agents: false, call: null, source: 'table', inRepo: ['.agents', 'skills'] },
  devin: { name: 'Devin for Terminal', own: ['.config', 'devin', 'skills'], agents: false, call: null, source: 'table', inRepo: ['.devin', 'skills'] },
  firebender: { name: 'Firebender', own: ['.firebender', 'skills'], agents: false, call: null, source: 'table', inRepo: ['.agents', 'skills'] },
  forge: { name: 'ForgeCode', own: ['.forge', 'skills'], agents: false, call: null, source: 'table', inRepo: ['.forge', 'skills'] },
  hermes: { name: 'Hermes Agent', own: ['.hermes', 'skills'], agents: false, call: null, source: 'table', inRepo: ['.hermes', 'skills'] },
  inferencesh: { name: 'inference.sh', own: ['.inferencesh', 'skills'], agents: false, call: null, source: 'table', inRepo: ['.inferencesh', 'skills'] },
  jazz: { name: 'Jazz', own: ['.jazz', 'skills'], agents: false, call: null, source: 'table', inRepo: ['.jazz', 'skills'] },
  iflow: { name: 'iFlow CLI', own: ['.iflow', 'skills'], agents: false, call: null, source: 'table', inRepo: ['.iflow', 'skills'] },
  kimchi: { name: 'Kimchi', own: ['.config', 'kimchi', 'harness', 'skills'], agents: false, call: null, source: 'table', inRepo: ['.kimchi', 'skills'] },
  kode: { name: 'Kode', own: ['.kode', 'skills'], agents: false, call: null, source: 'table', inRepo: ['.kode', 'skills'] },
  lingma: { name: 'Lingma', own: ['.lingma', 'skills'], agents: false, call: null, source: 'table', inRepo: ['.lingma', 'skills'] },
  mcpjam: { name: 'MCPJam', own: ['.mcpjam', 'skills'], agents: false, call: null, source: 'table', inRepo: ['.mcpjam', 'skills'] },
  minimax: { name: 'MiniMax Code', own: ['.minimax', 'skills'], agents: false, call: null, source: 'table', inRepo: ['.minimax', 'skills'] },
  vibe: { name: 'Mistral Vibe', own: ['.vibe', 'skills'], agents: false, call: null, source: 'table', inRepo: ['.vibe', 'skills'] },
  moxby: { name: 'Moxby', own: ['.moxby', 'skills'], agents: false, call: null, source: 'table', inRepo: ['.moxby', 'skills'] },
  mux: { name: 'Mux', own: ['.mux', 'skills'], agents: false, call: null, source: 'table', inRepo: ['.mux', 'skills'] },
  neovate: { name: 'Neovate', own: ['.neovate', 'skills'], agents: false, call: null, source: 'table', inRepo: ['.neovate', 'skills'] },
  ona: { name: 'Ona', own: ['.ona', 'skills'], agents: false, call: null, source: 'table', inRepo: ['.ona', 'skills'] },
  pochi: { name: 'Pochi', own: ['.pochi', 'skills'], agents: false, call: null, source: 'table', inRepo: ['.pochi', 'skills'] },
  posit: { name: 'Posit Assistant', own: ['.posit', 'assistant', 'skills'], agents: false, call: null, source: 'table', inRepo: ['.posit', 'assistant', 'skills'] },
  reasonix: { name: 'Reasonix', own: ['.reasonix', 'skills'], agents: false, call: null, source: 'table', inRepo: ['.reasonix', 'skills'] },
  rovodev: { name: 'Rovo Dev', own: ['.rovodev', 'skills'], agents: false, call: null, source: 'table', inRepo: ['.rovodev', 'skills'] },
  terramind: { name: 'Terramind', own: ['.terramind', 'skills'], agents: false, call: null, source: 'table', inRepo: ['.terramind', 'skills'] },
  tinycloud: { name: 'Tinycloud', own: ['.tinycloud', 'skills'], agents: false, call: null, source: 'table', inRepo: ['.tinycloud', 'skills'] },
  zcode: { name: 'ZCode', own: ['.zcode', 'skills'], agents: false, call: null, source: 'table', inRepo: ['.zcode', 'skills'] },
  adal: { name: 'Adal', own: ['.adal', 'skills'], agents: false, call: null, source: 'table', inRepo: ['.adal', 'skills'] },
  // No global folder of their own: these read the shared ~/.agents/skills folder, which every install writes.
  cline: { name: 'Cline', own: null, agents: true, call: 'slash', source: 'table', callDoc: 'https://docs.cline.bot/customization/skills' },
  dexto: { name: 'Dexto', own: null, agents: true, call: null, source: 'table' },
  fx: { name: 'fx', own: null, agents: true, call: null, source: 'table' },
  kimi: { name: 'Kimi Code CLI', own: null, agents: true, call: null, source: 'table' },
  loaf: { name: 'Loaf', own: null, agents: true, call: null, source: 'table' },
  sarvam: { name: 'Sarvam Code', own: null, agents: true, call: null, source: 'table' },
  warp: { name: 'Warp', own: null, agents: true, call: null, source: 'table' },
  zed: { name: 'Zed', own: null, agents: true, call: 'slash', source: 'table', callDoc: 'https://github.com/zed-industries/zed/blob/main/docs/src/ai/skills.md' },
  // A folder inside the repository only, with no global one. `100x install --project` writes it.
  eve: { name: 'Eve', own: null, agents: false, call: null, source: 'table', project: true, inRepo: ['agent', 'skills'] },
  promptscript: { name: 'PromptScript', own: null, agents: false, call: null, source: 'table', project: true, inRepo: ['.agents', 'skills'] },
};

// The order a person meets these apps in: the ones this repository is built around, then the apps with a folder of their
// own, then the ones that read only the shared folder.
export const APP_ORDER = Object.keys(APPS);

export const appIds = () => APP_ORDER.filter((id) => APPS[id]);
export const appName = (id) => APPS[id]?.name ?? id;
// The parent folder an app keeps its skills in, which is what an install checks for, so a plan names the app and not a file.
export const appFolder = (id, home = os.homedir()) => (APPS[id]?.own ? path.dirname(ownDir(id, home)) : home);
export const ownDir = (id, home = os.homedir()) => (APPS[id]?.own ? path.join(home, ...APPS[id].own) : null);
// The folder as the docs print it, with a leading ~ and forward slashes.
export const shownDir = (id) => (APPS[id]?.own ? '~/' + APPS[id].own.join('/') : '~/.agents/skills');
export const readsAgents = (id) => Boolean(APPS[id]?.agents);
export const isVendor = (id) => APPS[id]?.source === 'vendor';
// Every app the installer can link into: it has a folder of its own, or it reads the one folder every install writes.
export const installable = () => appIds().filter((id) => APPS[id].own || APPS[id].agents);
// The apps a default install already reaches, and the ones it has to be told about.
export const reachableByDefault = () => appIds().filter((id) => APPS[id].agents || APPS[id].project);
export const ownFolderApps = () => appIds().filter((id) => APPS[id].own);

// A list reads the way a sentence does: "A", "A and B", "A, B and C".
export const names = (ids) => {
  const list = ids.map((id) => appName(id));
  return list.length < 2 ? list.join('') : list.slice(0, -1).join(', ') + ' and ' + list.at(-1);
};

// How to call the skill in this app, as a person would type it, or null when no source states one.
// The same app is spelled more than one way in the wild: the skills CLI names Claude Code `claude-code`, Gemini CLI
// `gemini-cli`, Copilot `github-copilot`, and so on. `--also` takes either spelling, so a person who knows the app by its
// upstream id does not have to learn this table's short one first.
export const ALIASES = {
  'claude-code': 'claude',
  'gemini-cli': 'gemini',
  'github-copilot': 'copilot',
  'qwen-code': 'qwen',
  'kiro-cli': 'kiro',
  'mistral-vibe': 'vibe',
  'aider-desk': 'aider',
  'tabnine-cli': 'tabnine',
  'minimax-code': 'minimax',
  'posit-assistant': 'posit',
  'hermes-agent': 'hermes',
  'inference-sh': 'inferencesh',
  forgecode: 'forge',
  'codearts-agent': 'codearts',
  'command-code': 'commandcode',
  'trae-cn': 'traecn',
  'qoder-cn': 'qodercn',
  'autohand-code': 'autohand',
  'iflow-cli': 'iflow',
  'kimi-code-cli': 'kimi',
  'sarvam-code': 'sarvam',
  'antigravity-cli': 'antigravity',
  replit: 'amp',
  universal: 'amp',
  zenflow: 'zencoder',
};
// The table's own id for an app, whether a person typed that id or the one upstream uses.
export const canonical = (id) => (ALIASES[id] ? ALIASES[id] : id);
// The other spellings of an id, in the order a page should print them.
export const aliasesFor = (id) => Object.keys(ALIASES).filter((alias) => ALIASES[alias] === id).sort((a, b) => a.localeCompare(b));

export const callText = (id) => {
  const call = APPS[id]?.call;
  if (call === 'dollar') return '`$100x`';
  if (call === 'skill') return '`/skill:100x`';
  if (call === 'slash') return '`/100x`';
  if (call === 'at') return '`@100x`';
  if (call === 'name') return '`100x`';
  return null;
};

// The page that states this app's call form, or null. A call form without a page is a guess, so the tests refuse one.
export const callSource = (id) => APPS[id]?.callDoc ?? null;

// Front matter a skill could carry and most apps would ignore or refuse. None of the skills here uses one, and this list
// is why: it is the shape of the trap, with the page that states it.
export const PORTABLE_KEYS = [
  {
    key: 'allowed-tools',
    read: 'every app except Kiro CLI and Zencoder',
    why: 'The tool names differ from app to app (Bash, run_shell_command, terminal), so a list written for one app is wrong in another.',
    source: 'https://github.com/vercel-labs/skills/blob/main/docs/agents.md',
  },
  {
    key: 'model',
    read: 'Claude Code, for a local skill but not one an MCP server supplies; the open standard does not define it',
    why: 'A model name is one vendor id, so a value written for one app names nothing in another. 100x picks its models with the 100x-setup skill, not in front matter.',
    source: 'https://code.claude.com/docs/en/skills',
  },
  {
    key: 'context: fork',
    read: 'Claude Code only',
    why: 'A skill that needs its own context window is a skill that only runs in one app.',
    source: 'https://github.com/vercel-labs/skills/blob/main/docs/agents.md',
  },
  {
    key: 'hooks',
    read: 'Claude Code, Cline and Kiro CLI only',
    why: 'A hook is a behaviour the skill depends on, and the apps that ignore it run the skill anyway, without the hook.',
    source: 'https://github.com/vercel-labs/skills/blob/main/docs/agents.md',
  },
];

// The apps whose own folder is on this machine and that a default install therefore does not reach, because they do not
// read the shared folder. An app that reads both is reached already, so it is never listed as missing.
export const appsHere = (home = os.homedir()) => appIds().filter((id) => {
  const app = APPS[id];
  if (!app.own || app.agents) return false;
  return fs.existsSync(appFolder(id, home));
});

// Every app whose own folder is on this machine, whether a default install reaches it or not. An app with no folder of its
// own has no footprint to find, so it is never counted here: the shared folder it reads is what the install writes.
export const allAppsHere = (home = os.homedir()) => appIds().filter((id) => Boolean(APPS[id].own) && fs.existsSync(appFolder(id, home)));

// Two app ids may share one folder only when it is the shared folder every install writes; a second id on one own folder
// would make the closing line name an app whose skills are someone else's. The tests hold this.
export const sharedOwnDirs = () => {
  const seen = new Map();
  for (const id of appIds()) {
    const dir = shownDir(id);
    if (dir === '~/.agents/skills') continue;
    if (!seen.has(dir)) seen.set(dir, []);
    seen.get(dir).push(id);
  }
  return [...seen].filter(([, ids]) => ids.length > 1);
};

export const SOURCES = {
  vendor: 'the app\'s own documentation',
  table: 'https://github.com/vercel-labs/skills/blob/main/docs/agents.md',
};
