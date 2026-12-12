# Harnesses

100x is skill folders plus one command line tool, so it runs in any app that loads `SKILL.md` folders and can run shell commands.
This page lists the 73 apps this repo installs into. It is generated from `lib/apps.mjs`, so a row cannot say one thing while the table says another.

Every one of them is reached by `100x install`: 23 read `~/.agents/skills`, which every install writes, and the other 50 take a link in their own folder with `--also <id>` or `--also all`.

## What compatibility means here

- **The folder.** A skill is a folder with a `SKILL.md` in it. The app either reads the shared `~/.agents/skills` folder or its own, and the tables below say which.
- **The call.** A skill starts with a slash (`/100x`), a dollar sign (`$100x`), an at sign (`@100x`) or the `/skill:` prefix that Pi uses. The Call column links the page that states the form, which is the app's own page where it states one and a published guide where it does not; where no source states one, the row says so instead of guessing.
- **The format.** Every skill here is plain `SKILL.md`: `name` and `description` in the front matter, a body under 500 lines, and the first 200 characters of the description carrying the words that make it fire. No harness-specific key, and no `allowed-tools`, whose tool names differ from app to app and which some apps do not read.
- **The tool.** The skills call `100x`, which needs Node 22 or newer and git, and nothing an app injects. A judge or a helper is a separate process, so an app that cannot run commands cannot run 100x.

### Front matter that does not travel

A skill folder can carry keys that only some apps read. None of the skills here carries one, because a key an app ignores is a promise the skill breaks silently:

| Key | Who reads it | Why it is not used here |
|---|---|---|
| `allowed-tools` | every app except Kiro CLI and Zencoder | The tool names differ from app to app (Bash, run_shell_command, terminal), so a list written for one app is wrong in another. |
| `model` | Claude Code, for a local skill but not one an MCP server supplies; the open standard does not define it | A model name is one vendor id, so a value written for one app names nothing in another. 100x picks its models with the 100x-setup skill, not in front matter. |
| `context: fork` | Claude Code only | A skill that needs its own context window is a skill that only runs in one app. |
| `hooks` | Claude Code, Cline and Kiro CLI only | A hook is a behaviour the skill depends on, and the apps that ignore it run the skill anyway, without the hook. |

The front matter these skills do carry is `name`, `description`, `license`, `compatibility`, `metadata`, which every app in the tables reads.

## How the install reaches an app

| Route | What it does | For |
|---|---|---|
| `100x install` | Links every skill into `~/.agents/skills` | an app that reads the shared folder |
| `100x install --also <id>` | Links them into that app's own folder too | an app that reads its own folder |
| `100x install --also all` | Every app whose folder is on this machine | a machine with several apps |
| `100x install --also-dir <folder>` | Any folder an app reads, by path | an app this table does not list |
| `100x install --project [<dir>]` | Copies them into `<dir>/.agents/skills` | a cloud or sandboxed agent that reads the repository |
| `100x install --project --project-apps <id,...>` | Copies them into the folder that app reads inside a repository, such as `.claude/skills` | an app opened on a checkout, whose repository folder is not the shared one |

The ids are the ones in the tables below. `100x install --dry-run` prints what it would link where, and a machine with thirty app folders gets a closing line that names three and counts the rest.

## Apps with their own skills folder

| App | Call | Skills folder | Folder from |
|---|---|---|---|
| Adal (`adal`) | not stated by a source | `~/.adal/skills` | the shared table |
| AiderDesk (`aider`) | not stated by a source | `~/.aider-desk/skills` | the shared table |
| Amp, Replit and Universal (`amp`) | not stated by a source | `~/.config/agents/skills` | the shared table |
| Antigravity (`antigravity`) | not stated by a source | `~/.gemini/config/skills` | the shared table |
| AstrBot (`astrbot`) | not stated by a source | `~/.astrbot/data/skills` | the shared table |
| Autohand Code (`autohand`) | not stated by a source | `~/.autohand/skills` | the shared table |
| Bob (`bob`) | not stated by a source | `~/.bob/skills` | the shared table |
| Claude Code (`claude`) | [`/100x`](https://code.claude.com/docs/en/skills) | `~/.claude/skills` | its own docs |
| Code Studio (`codestudio`) | not stated by a source | `~/.codestudio/skills` | the shared table |
| CodeArts Agent (`codearts`) | not stated by a source | `~/.codeartsdoer/skills` | the shared table |
| CodeBuddy (`codebuddy`) | not stated by a source | `~/.codebuddy/skills` | the shared table |
| Codemaker (`codemaker`) | not stated by a source | `~/.codemaker/skills` | the shared table |
| Command Code (`commandcode`) | not stated by a source | `~/.commandcode/skills` | the shared table |
| Continue (`continue`) | not stated by a source | `~/.continue/skills` | the shared table |
| Cortex (`cortex`) | not stated by a source | `~/.snowflake/cortex/skills` | the shared table |
| Crush (`crush`) | not stated by a source | `~/.config/crush/skills` | the shared table |
| Deep Agents (`deepagents`) | not stated by a source | `~/.deepagents/agent/skills` | the shared table |
| Devin for Terminal (`devin`) | not stated by a source | `~/.config/devin/skills` | the shared table |
| Firebender (`firebender`) | not stated by a source | `~/.firebender/skills` | the shared table |
| ForgeCode (`forge`) | not stated by a source | `~/.forge/skills` | the shared table |
| Hermes Agent (`hermes`) | not stated by a source | `~/.hermes/skills` | the shared table |
| iFlow CLI (`iflow`) | not stated by a source | `~/.iflow/skills` | the shared table |
| inference.sh (`inferencesh`) | not stated by a source | `~/.inferencesh/skills` | the shared table |
| Jazz (`jazz`) | not stated by a source | `~/.jazz/skills` | the shared table |
| Junie (`junie`) | not stated by a source | `~/.junie/skills` | the shared table |
| Kimchi (`kimchi`) | not stated by a source | `~/.config/kimchi/harness/skills` | the shared table |
| Kode (`kode`) | not stated by a source | `~/.kode/skills` | the shared table |
| Lingma (`lingma`) | not stated by a source | `~/.lingma/skills` | the shared table |
| MCPJam (`mcpjam`) | not stated by a source | `~/.mcpjam/skills` | the shared table |
| MiniMax Code (`minimax`) | not stated by a source | `~/.minimax/skills` | the shared table |
| Mistral Vibe (`vibe`) | not stated by a source | `~/.vibe/skills` | the shared table |
| Moxby (`moxby`) | not stated by a source | `~/.moxby/skills` | the shared table |
| Mux (`mux`) | not stated by a source | `~/.mux/skills` | the shared table |
| Neovate (`neovate`) | not stated by a source | `~/.neovate/skills` | the shared table |
| Ona (`ona`) | not stated by a source | `~/.ona/skills` | the shared table |
| OpenClaw (`openclaw`) | not stated by a source | `~/.openclaw/skills` | the shared table |
| OpenHands (`openhands`) | not stated by a source | `~/.openhands/skills` | the shared table |
| Pochi (`pochi`) | not stated by a source | `~/.pochi/skills` | the shared table |
| Posit Assistant (`posit`) | not stated by a source | `~/.posit/assistant/skills` | the shared table |
| Qoder (`qoder`) | not stated by a source | `~/.qoder/skills` | the shared table |
| Qoder CN (`qodercn`) | not stated by a source | `~/.qoder-cn/skills` | the shared table |
| Reasonix (`reasonix`) | not stated by a source | `~/.reasonix/skills` | the shared table |
| Roo Code (`roo`) | not stated by a source | `~/.roo/skills` | the shared table |
| Rovo Dev (`rovodev`) | not stated by a source | `~/.rovodev/skills` | the shared table |
| Tabnine CLI (`tabnine`) | not stated by a source | `~/.tabnine/agent/skills` | the shared table |
| Terramind (`terramind`) | not stated by a source | `~/.terramind/skills` | the shared table |
| Tinycloud (`tinycloud`) | not stated by a source | `~/.tinycloud/skills` | the shared table |
| Trae (`trae`) | not stated by a source | `~/.trae/skills` | the shared table |
| Trae CN (`traecn`) | not stated by a source | `~/.trae-cn/skills` | the shared table |
| ZCode (`zcode`) | not stated by a source | `~/.zcode/skills` | the shared table |

## Apps that read `~/.agents/skills`

These need no flag: every install writes that folder, and the tool says at the end that it reaches them already.

| App | Call | Skills folder | Folder from |
|---|---|---|---|
| Augment (`augment`) | [`/skill:100x`](https://docs.augmentcode.com/cli/skills) | `~/.agents/skills` | its own docs |
| Cline (`cline`) | [`/100x`](https://docs.cline.bot/customization/skills) | `~/.agents/skills` | the shared table |
| Codex (`codex`) | [`$100x`](https://learn.chatgpt.com/docs/build-skills) | `~/.agents/skills` | its own docs |
| Cursor (`cursor`) | [`/100x`](https://cubic.dev/blog/cursor-skills) | `~/.agents/skills` | its own docs |
| Dexto (`dexto`) | not stated by a source | `~/.agents/skills` | the shared table |
| Droid (`droid`) | not stated by a source | `~/.agents/skills` | the shared table |
| fx (`fx`) | not stated by a source | `~/.agents/skills` | the shared table |
| Gemini CLI (`gemini`) | [`/100x`](https://github.com/google-gemini/gemini-cli/blob/main/docs/cli/skills.md) | `~/.agents/skills` | its own docs |
| GitHub Copilot (`copilot`) | [`/100x`](https://github.com/github/awesome-copilot/blob/main/website/src/content/docs/learning-hub/creating-effective-skills.md) | `~/.agents/skills` | its own docs |
| Goose (`goose`) | [`100x`](https://github.com/block/goose/blob/main/documentation/docs/guides/context-engineering/using-skills.md) | `~/.agents/skills` | the shared table |
| Grok (`grok`) | [`/100x`](https://docs.grok.com/build/features/skills-plugins-marketplaces) | `~/.agents/skills` | the shared table |
| Kilo Code (`kilo`) | not stated by a source | `~/.agents/skills` | the shared table |
| Kimi Code CLI (`kimi`) | not stated by a source | `~/.agents/skills` | the shared table |
| Kiro CLI (`kiro`) | [`/100x`](https://kiro.dev/docs/skills/) | `~/.agents/skills` | the shared table |
| Loaf (`loaf`) | not stated by a source | `~/.agents/skills` | the shared table |
| OpenCode (`opencode`) | [`@100x`](https://opencode.ai/docs/skills/) | `~/.agents/skills` | its own docs |
| Pi (`pi`) | [`/skill:100x`](https://github.com/badlogic/pi-mono/blob/main/packages/coding-agent/docs/skills.md) | `~/.agents/skills` | the shared table |
| Qwen Code (`qwen`) | [`/100x`](https://github.com/QwenLM/qwen-code/blob/main/docs/users/features/skills.md) | `~/.agents/skills` | the shared table |
| Sarvam Code (`sarvam`) | not stated by a source | `~/.agents/skills` | the shared table |
| Warp (`warp`) | not stated by a source | `~/.agents/skills` | the shared table |
| Windsurf (`windsurf`) | [`@100x`](https://docs.windsurf.com/de/windsurf/cascade/skills) | `~/.agents/skills` | the shared table |
| Zed (`zed`) | [`/100x`](https://github.com/zed-industries/zed/blob/main/docs/src/ai/skills.md) | `~/.agents/skills` | the shared table |
| Zencoder and Zenflow (`zencoder`) | not stated by a source | `~/.agents/skills` | the shared table |

## Project and cloud agents

A cloud agent, a CI job or a container usually reads the repository and not the home folder. `100x install --project [<dir>]` copies every skill into `<dir>/.agents/skills`, the folder the shared-agents standard names, and records each copy it made. `100x install --uninstall` removes the whole install, these copies with it, and leaves a copy you edited and a folder it did not make. A copy and not a link, because a repository is opened on other machines.

Eve and PromptScript are project-only. Their row in the shared table has no global folder at all, so a project copy is the only way in: PromptScript reads `.agents/skills`, which `--project` writes, and Eve reads `agent/skills`, which `--project --project-apps eve` writes.

The skills CLI names some of these apps differently from this table. `--also` takes either spelling, so `--also claude-code` and `--also claude` link the same folder. When a page you found names an app by its skills CLI id, one of these is the row: `claude-code` for Claude Code, `gemini-cli` for Gemini CLI, `github-copilot` for GitHub Copilot, `qwen-code` for Qwen Code, `kiro-cli` for Kiro CLI, `mistral-vibe` for Mistral Vibe, `aider-desk` for AiderDesk, `tabnine-cli` for Tabnine CLI, `minimax-code` for MiniMax Code, `posit-assistant` for Posit Assistant, and the rest are in `lib/apps.mjs`.

A repository folder is the shared one for 13 of them. The other 54 read a folder of their own inside a checkout, and 8 name no repository folder at all. `--project` writes the shared folder; `--project --project-apps <id,...>` writes the folder that app reads as well, and `--project-apps all` writes every folder that is not the shared one.

## What is not claimed

- **Run here.** Cursor and Claude Code have had full 100x runs by the author. A folder on this machine proves the installer writes the right path, not that 100x was used inside the app. Where the folder comes from a document, the last column says which document.
- **Every app version.** A folder can move between releases. This page was checked against the sources below on 9 December 2026. When a row looks wrong, that app's own page is the one to read.
- **Windows and Linux.** Every path here is relative to the home folder, so the same path holds on each system. The link itself is the only app-specific part, and it already becomes a junction on Windows.

## Sources

The 7 rows marked "its own docs" were read from that app's own page. The rest come from the shared table, checked against the compatibility matrix where it has a row. All of them were read on 9 December 2026:

- https://raw.githubusercontent.com/vercel-labs/skills/main/docs/agents.md, the per-app folder table: every row not marked "its own docs"
- https://agentskills.io/specification, the `SKILL.md` contract every row depends on
- https://codylindley.github.io/ai-harness-engineering-compatibility-matrix/, which of the listed products read `.agents/skills`, `.claude/skills`, `.cursor/skills` and `.codex/skills`
- https://raw.githubusercontent.com/google-gemini/gemini-cli/main/docs/cli/creating-skills.md, Gemini CLI and its `.agents/skills` alias
- https://opencode.ai/docs/skills/, OpenCode and its compatibility folders
