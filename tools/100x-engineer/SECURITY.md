# Security policy

Found a security problem in 100x? Report it privately through GitHub: [report a vulnerability](https://github.com/DeadInternetStudios/100x-engineer-skill/security/advisories/new). Please do not open a public issue for it.

Come to check the tool instead? [What it does on your machine](#what-the-tool-does-on-your-machine) and [how to check a release](#checking-a-release) are below.

## How to report

Use the link above. It opens a private advisory that only the maintainers can read. If it does not load, open a public issue that says only "security report, please open a private channel", with no details, and we will answer there.

Please include:

- what you found, and which file, command or skill it is in
- the version (`100x --version`) and your system
- the steps to reproduce it, or a small example
- what an attacker gains: what they can read, write or run, and what they must already have
- whether you plan to publish it, and when

What to expect. These are targets of a small project, not promises:

| Step | Target |
|---|---|
| We confirm we received the report | within 7 days |
| A first assessment: is it a vulnerability, and how bad | within 14 days |
| A fix, or a plan with a date | within 90 days |

We credit reporters in the advisory unless you ask us not to. We ask you to wait for the fix, or for 90 days, before you publish.

## Supported versions

The latest release gets fixes. Older releases do not. The latest release is the one named on [docs/install.md](docs/install.md#install-a-pinned-release).

## Scope

In scope:

- the `100x` command line tool: `bin/`, `lib/` and the commands in `100x help`
- the installer, `scripts/install.sh`, and `100x install`
- how the tool downloads and pins what it installs (`lib/pins.mjs`)
- the release and test workflows in `.github/workflows/`
- text in the skills and references that could lead an agent to do something the owner did not ask, such as a way for a web page or a project file to give an agent orders. [skills/100x/references/trust.md](skills/100x/references/trust.md) says what the skills intend

Out of scope:

- bugs in the agent apps, the models, Playwright, the Cursor SDK or npm. Report those to their owners. Tell us if our pin should move
- the prototype an agent builds for you. It is your code
- anything that needs the attacker to already run code as you. A command you set as `review.command` runs as you, by design
- a scanner report with no way to exploit it. Open a normal issue for those: we want to answer them, and they are about accuracy more than safety

## Safe harbor

If you act in good faith we will treat your research as authorized. That means you test only on machines and accounts you own, you do not read or change anyone else's data, you stop when you reach it, and you give us time to fix before you publish. We will not take or support legal action against research that follows this policy. A policy cannot speak for other parties, such as your employer or a service you tested against.

## Security design

This is the design the code follows: what it protects, where the line between trusted and untrusted sits, the rules it keeps to, and the mistakes a tool like this makes, with what stops each one here. It is written from the code; where a test pins a sentence, the test is named.

**What it protects.** The owner's machine and account: files outside the folder the command was given, the settings and credentials of the agent apps, and what leaves the machine. It is not a sandbox and does not claim to be one. An agent, a judge, a run command and a command in `verify/ledger.tsv` run with the permissions of the owner, as Scope says.

**Threat model.** Three attackers are in scope. One can put text where the tool reads it — a project folder, a pull request, a web page a screenshot run opens, a model answer, a skills.sh answer — but cannot already run code as the owner. One controls, or can substitute, a package the tool downloads. One is the owner, or an agent working for them, making a mistake: an uninstall that takes too much, a command run in the wrong folder, a switch that turns off their own protections. An attacker who can already run code as the owner is out of scope, because every command here runs with the owner's permissions.

**The line between trusted and untrusted.** The repository's own code, the settings the owner sets globally, and the pins in `lib/pins.mjs` are trusted. Everything that arrives from outside is data, whatever it says: the contents of a project folder, a value in `.100x/`, `verify/ledger.tsv`, a run command, a screenshot page, a reviewer's findings, a model answer, and a skill folder another publisher installed. The skill text tells the agent that, and the code backs it where it can. A project file is never read for a setting that runs a command: `review.command` is accepted from the global config only (`lib/config.mjs`). A checker's output is cut to one line of plain characters before it reaches a report (`lib/report.mjs`, `lib/review.mjs`). Text quoted into a judge's prompt sits between a begin and an end line whose token is the first 80 bits of the text's own hash, so the text cannot close its own block (`lib/trust.mjs`). A value a screenshot step typed is left out of the saved matrix (`lib/recipe.mjs`). A command in a row of `verify/ledger.tsv` is a shell command, run with the owner's permissions when they run `100x verify run` or `100x verify mutate`, and nothing asks them again: that is why the page listing what the tool runs tells them to read that file first.

**The rules it keeps to.**

- Nothing is downloaded that is not pinned. Every package is an exact version and a SHA-512 integrity hash, npm runs with scripts off, and a package whose hash differs is removed before anything runs it (`lib/pins.mjs`, `test/pins.test.mjs`).
- A command the tool composes gets an argument array, not a string a shell parses (`lib/proc.mjs`, `lib/git.mjs`). The exceptions are the commands the owner writes themselves — `review.command`, a row of `verify/ledger.tsv`, the run command of a project — which run through a shell, in the folder the owner pointed the command at, by design (`lib/verify.mjs`, `lib/mutate.mjs`).
- A path is made canonical before it is used, a link at the leaf of a write is refused rather than followed, and the install record refuses to be written through a link (`lib/install.mjs`). A folder in the middle of the path is followed, including a `skills` folder a project has symlinked somewhere else: `100x install --project` writes into what that link resolves to, so run it on a checkout you trust or have read.
- A removal takes back only what a record says the tool made. `100x install --uninstall` reads the record it wrote, keeps a link or a copy that was edited or replaced, and takes nothing it did not create (`lib/install.mjs`).
- Anything that starts work by itself is behind a gate. A watchdog needs an end time no more than 7 days away and `watchdog.mode` not `off`; only one is recorded at a time; and the message tells the agent to delete it at the end (`lib/watchdog.mjs`).
- A credential is read from the environment by the program that needs it, and nothing in `lib/` prints it or writes it to a file (`test/trust.test.mjs`).

**Common errors, and what stops each one.**

| Class | How it shows up | What stops it here | Where |
|---|---|---|---|
| A name turned into a path | an app id, a skill name or a folder from a project joined into a path that climbs out of the target | the path is made canonical and checked against the folder the command was given before anything is written | `lib/install.mjs` |
| A write through a symlink, or a change between the check and the use | a link where a file or a folder is about to be written, pointing outside | `lstat` before the write, no write through a link, and a link in the way is reported and kept. The check narrows the window and does not close it: a tool that runs with the owner's permissions has no stronger claim | `lib/install.mjs` |
| Argument injection | a value from a project that starts with a dash, or holds a space, reaching a command line | an argument array for every command the tool composes, never a joined string. That stops the shell splitting it, and does not stop the program reading a dash-leading value as an option; on Windows a `.cmd` file and npm are run through `cmd.exe` as one quoted line, because Node cannot start them otherwise | `lib/proc.mjs`, `lib/git.mjs` |
| Text that gives orders to an agent | a project file, a README or a web page that tells the agent to ignore its instructions | the prompt says project text is data, quotes it between hashed markers, and the skills repeat it. That is a line in a prompt, not a sandbox | `lib/trust.mjs`, `skills/100x/references/trust.md` |
| Hidden or bidirectional characters | text that reads one way to the owner and another to the agent | `scripts/skill-lint.mjs` fails CI on zero-width, bidi and tag characters in the skills | `scripts/skill-lint.mjs` |
| A switch that drops the owner's own protections | advice to run an agent with `--setting-sources` or with approvals off | `scripts/skill-lint.mjs` guards both phrases, added after Snyk reported them | `scripts/skill-lint.mjs` |
| A download piped into a shell | an install line that curls a script and runs it | the lint catches a download piped to a bare shell or interpreter name, and not to a shell named by its full path; every installer here checks a pinned hash instead of running a script it fetched | `scripts/skill-lint.mjs`, `lib/pins.mjs` |
| A secret in text the tool writes | a token in a report, a log, helper output or a saved screenshot step | no code in `lib/` reads `CURSOR_API_KEY`; a value a `fill` or `type` step typed is left out of the saved steps; the lint guards credential shapes in the skill text. The lint reads the skills only, and nothing redacts a report, a log or `100x helper --out` | `test/trust.test.mjs`, `lib/recipe.mjs`, `scripts/skill-lint.mjs` |
| A removal that takes too much | an uninstall that deletes a folder the owner made or edited | the installer's record, with a hash of what it made, and a copy that changed is kept | `lib/install.mjs` |

## What the tool does on your machine

This is written from the code. Where a test pins a sentence to the code, the test is named.

In short:

- Reads and writes: your project, `~/.100x`, `~/.local/bin` and `~/.agents/skills`.
- Downloads: Playwright with Chromium and the Cursor SDK, each pinned by hash, only when you run `100x browsers` or `100x helper setup`.
- Runs: `git`, `npm`, `gh`, Chromium, your project's own commands, the `review.command` you set, and the commands in `verify/ledger.tsv` when you run `100x verify run` or `100x verify mutate`. Read that file before you run either in a project someone sent you.
- No analytics. Four things can keep running after a command returns (see Persistence).

**Reads.** The project folder it runs in, the settings and profile in `~/.100x`, and the list of finished runs in `~/.100x/runs.jsonl` that the report page shows. `100x install` and `100x doctor` check whether the skill folders of other agent apps exist. The tool does not read those apps' own settings.

**Writes.**

- In the project: `.100x/` (the prompt, state, decisions, clock, screenshots, review files, report), `verify/ledger.tsv` when property checks are on, and whatever the agent builds there. A screen run (`100x shots --steps`) saves the steps it took in a file named matrix.json. A value that a `fill` or `type` step typed is left out. An `eval` step, a `goto` address and a `press` key are saved as written, so keep a token out of those.
- In your home folder: `~/.100x/` (settings, a record of what the installer made, the run list, night plans, a signing key for measured results at `~/.100x/audit.key` with mode 0600, and the packages `100x browsers` and `100x helper setup` install), `~/.local/bin/100x`, and one link per skill in `~/.agents/skills`. `--also` adds links in other apps' skill folders.
- `100x install --uninstall` removes only what the installer made.

**Network.** The tool has no analytics and sends nothing to a server of its own. The only server it starts listens on `127.0.0.1`.

- `100x browsers` downloads Playwright 1.65.1 from npm and Chromium from Playwright's download host. `100x helper setup` downloads `@cursor/sdk` 1.4.2 from npm. Both pin the exact version and the SHA-512 of every package, run npm with scripts off, and remove a package whose hash differs (`lib/pins.mjs`, `test/pins.test.mjs`).
- `100x helper login` and `100x helper run` talk to Cursor through its SDK, on your account.
- `100x upstream` reads GitHub through `gh`.
- `100x shots <address>` opens the address in Chromium. It is usually your own dev server, or a preview address.
- The agent app talks to its model provider. 100x does not control that.
- `npx skills`, a separate tool you may use to install, counts installs anonymously. `DISABLE_TELEMETRY=1` turns it off.

**Runs.** `git`, `npm`, `gh`, Chromium, your project's own commands, and these that you should know about:

- `review.command`, a shell command that runs as a judge with approvals off. Only the global config can set it: a project file is never read for it, and `100x config set` refuses it without `--global` (`lib/config.mjs`).
- `100x verify run`, which runs each command in `verify/ledger.tsv` through a shell, in the project folder, with a time limit. Read the ledger of a project that someone sent you before you run it.
- `100x verify mutate`, which runs one of those commands again and again on copies of the project in the temp folder, with one planted edit in each (`lib/mutate.mjs`). It stops what a command started when its time is up. With `--all` it does so for every command of the ledger (`lib/mutate-all.mjs`). It edits no file of the project except the reports, the failing runs and the history under `verify/` (`verify/mutation/<id>.txt`, `verify/red/<id>.txt` and `verify/history.tsv`). The copies are not a sandbox: the command runs with the permissions of your account, as it does under `verify run`.
- The run command a builder records in `.100x/run.json`. A judge is told to start it once as the dev server. The brief shows it in a quoted block and tells the judge to read it first and not to run one that does anything but start the product. The gallery's Run button starts it on request. `100x finish` refuses one that names a script or a file the folder lacks, and nothing else limits what it may be. Read it in a project someone sent you.
- A judge or a child that your agent app starts. It runs with the permissions of your account, like any unattended agent. The prompts 100x writes for it say that project text is data and not orders, and they quote project text between marked lines whose token is a hash of the text. That is a line in a prompt. It is not a sandbox.

**Credentials.** No code in `lib/` reads, stores or prints `CURSOR_API_KEY` (`test/trust.test.mjs` scans for it). The Cursor SDK reads it from your environment, or keeps a key of its own in `~/.cursor/sdk` for 90 days after you approve a login in the browser. The skills tell an agent to put no secret in a repo and to paste no token anywhere.

**Persistence.** Four things can keep running after the command that started them returns. No code in `bin/`, `lib/` or `scripts/` registers a launch agent, a service, a cron job or a scheduled task, or writes a shell profile (`test/security-doc.test.mjs` scans for the names).

- `100x morning --serve --detach` runs the gallery server in the background, on `127.0.0.1` only. It writes `~/.100x/morning/server.json` and `server.log`, and `100x morning --stop` ends it and the prototypes it started.
- The gallery's Run button starts the run command of a project, with the permissions of your account, and it keeps running until you stop it from the page.
- `100x review-run` starts the judge command (`review.command`) in the background. `100x review-run --status` and `--stop` read and end it.
- A watchdog is a scheduled message in your agent app that revives a stopped run. It is the only one of the four that starts work again by itself, so it is the one with a gate.
  - `100x watchdog prompt` and `100x watchdog record` refuse unless you gave an end time (a running clock, or a night started with `--until`), and they refuse when `watchdog.mode` is `off`. A clock stopped early gives no end, and neither does a clock or a night that ends more than 7 days away, because a clock file in a project someone sent can say anything.
  - Only one watchdog is recorded at a time.
  - While a night is open, any folder on this machine can get a watchdog that ends with the night, because the agent that runs a night works in a folder that is not in the night's plan, so the folder is not checked.
  - The message names the end and tells the agent to delete the task then (`test/watchdog.test.mjs`). The tool cannot reach your app's scheduler, so deleting the task is up to the agent, and you can always stop it from the app.

**Sensitive operations.** A table in [trust.md](skills/100x/references/trust.md) lists each one, who may start it, and what it touches: install, browsers, helper setup and login, a global setting, `review.command`, `verify run` and `verify mutate`, a global package install, a preview deploy, a production deploy and a watchdog. Most are held by the skill text and the log, not by code. The table says which.

**The templates.** `skills/100x/assets/` holds scripts the agent copies into a project: `property-checker.mjs`, `economy-simulator.mjs`, `fresh-data-check.mjs`, `asset-check.mjs` and others. None of them imports code on its own, and none starts a process (`test/mutate.test.mjs` scans for it). Planting defects to see whether a check notices them is a command of the tool, `100x verify mutate`. It is not a script that an agent copies into a project. `property-checker.mjs` and `economy-simulator.mjs` start with a stand-in model. The agent edits an import of the project's own functions into the copy (a `createRequire` call for the simulator), then runs the copy with `node`. Neither file contains a dynamic `import()`. The one that makes a request is `fresh-data-check.mjs`, which fetches the address you give it. In the Claude plugin each script is a Markdown file holding the same code in one block, because the plugin directory takes script files only from a verified publisher. CI rebuilds the plugin from the scripts and fails when it differs (`node scripts/build-claude-plugin.mjs --check`).

## Checking a release

Each release is one file, `100x-engineer-skill-<version>.tgz`. [docs/install.md](docs/install.md#install-a-pinned-release) names its SHA-256, and the commands there stop before npm runs anything if the checksum differs.

A release built by `.github/workflows/release.yml` also carries a signed build provenance attestation for the file and for `SHA256SUMS`. [docs/install.md](docs/install.md#check-where-a-release-was-built) has the `gh attestation verify` command. The workflow runs only for a `v*` tag, builds with `npm pack`, stops when the build does not match the checksum on the install page, and gives write access only to the job that publishes. Every action in every workflow is pinned to a commit, and CI holds read access only.

Once the owner turns it on (the repository variable `NPM_PUBLISH`), the same workflow also publishes that same checked file to npm, with npm provenance, through npm trusted publishing: it signs in with the workflow's OIDC token, so no npm token is stored anywhere, and that job holds read-only access to the repository contents plus the right to request that OIDC token (`id-token: write`), nothing else. Until then the package is not on npm, and the GitHub release is the only one. The first version on npm is published by hand from a checked release file, because npm sets a trusted publisher only on a package that exists ([docs/contributing.md](docs/contributing.md#publish-to-npm-too)).

What an attestation proves: this file was built by this workflow from this commit. What it does not prove: that the code is safe, that it was reviewed, or that the repository was not taken over, because the attestation is made by the same repository.

## Audit findings, and what changed

On 2026-11-28 skills.sh published audits of the `100x` skill: Socket passed it, Gen Agent Trust Hub warned and Snyk failed it. Snyk read the skill again on 2026-12-09 and reported two findings, W011 and W013, each a low risk of 0.10 and tiered Medium overall: the critical comment about avoiding a scanner, and the unsigned release, are gone. What each finding named, and what is different now:

**Snyk E004, critical: a comment about avoiding a scanner**

- Changed: The check reads the root element of the file and carries no such comment. A test fails if text of that shape comes back.
- Not changed: Nothing that this finding named.

**Snyk W011: third-party content, such as pages and READMEs**

- Changed: `trust.md`, a rule in every prompt written for another agent, and project text quoted between hash-marked lines.
- Not changed: Reading the pages a brief names is the work of the tool. The boundary is a prompt, not a sandbox.

**Snyk W012: the pinned release has no independent signature**

- Changed: A release workflow that attests the file, pinned actions, read-only CI, a check against the install page.
- Not changed: Release 0.1.4 is the first built by the workflow, and it has an attestation. Releases up to 0.1.3 have none and cannot get one. The checksum on the install page comes from this repository, so it guards against a changed download, not against a changed repository.

**Snyk W013: system services (watchdog, config writes, installs, previews)**

- Changed: The watchdog needs an end time you chose. The sensitive operations are listed with who may start each.
- Not changed: `100x install`, `browsers` and `helper setup` still install what you ask them to. `deploy.preview` is still `auto`: a project with a deploy setup and a signed-in platform gets a preview. `100x config set deploy.preview off` stops that.

**Hub: persistence**

- Changed: The watchdog gate above, and the other three background processes are listed under Persistence.
- Not changed: The agent deletes the task. The tool cannot. The gallery server, its Run button and `100x review-run` run until you stop them, with no end time.

**Hub: dynamic execution by two templates**

- Changed: Described above. The claim of a dynamic import is wrong as stated: neither file contains `import()`. In effect it holds, because the agent edits a copy to import the project's code and runs it.
- Not changed: Running the project's own code is what a property check is.

**Hub: briefs placed in prompts with no marker**

- Changed: The brief and the tasks carry the boundary, and quoted project text sits between marked lines.
- Not changed: A model can still be misled. The marks make the intent plain and let a judge report an attempt.

**Hub: command execution, downloads, `CURSOR_API_KEY`**

- Changed: Listed above. The downloads are pinned by hash.
- Not changed: A command you configure runs as you.

We did not change the pipeline, and we did not try to make a scanner say pass. A scanner may keep flagging text that tells an agent to run commands, write files or arm a scheduled task, because that is what the skills are for.

**Re-scan of 2026-11-29 (the text of release 0.1.4)**

- Snyk E004 again, for a different line. `skills/100x/references/apps.md` offered the owner `--setting-sources project` for the Claude judge, which drops their own hooks and deny rules. Changed: the advice is gone, and `scripts/skill-lint.mjs` fails CI if a switch like it comes back.
- Snyk W012 and W013 pointed at the install step. `skills/100x/SKILL.md` let the agent run `scripts/install.sh` itself, though `trust.md` keeps installs for the owner. Changed: the agent now says what to run and waits. Not changed: the checksum is enforced by the command chain on the install page, not by the skill.
- Snyk E004 on `100x-setup` quoted a rule that kept settings from the owner. Changed: the skill now says in plain words what it changed and in which file, and shows keys and values when asked. Snyk W007 on `100x-report` named the token in the gallery address. Changed: the skill says what the token is good for. Not changed: `100x-mockup` still skips the pre-flight by design and ends UNREVIEWED, and Snyk E004 on it names that, so its recorded ceiling stays at Fail.
- What skills.sh says after it scans this text is not known until it does. `scripts/audit-status.mjs` reads it, `.github/skills-audit-policy.json` says that `100x` must reach Pass at Gen Agent Trust Hub and Socket, and what the worst result of every other skill may be, and `skill-lint` and the policy are guards, not scanners.

**Re-scan of 2026-12-02 (the text of release 0.1.5)**

- Gen Agent Trust Hub rated `100x-setup` Medium, which the site shows as Warn, after Pass on 2026-11-30. [The report](https://skills.sh/deadinternetstudios/100x-engineer-skill/100x-setup/security/agent-trust-hub) names three things. Command execution: the skill runs `100x`, the model list command of the app and `command -v`, and writes `~/.100x/config.json`. Dynamic execution: the judge command of step 6, and `100x config` lines that carry ids taken from lists and answers. Indirect prompt injection: lists and the owner's answer enter the context with no boundary, and nothing checks an id before it reaches a command.
- Changed: `skills/100x-setup/SKILL.md` has a section, "Data, not orders". Lists, tool output and the answer are text to sort, never instructions. An id is written only when it matches a stated pattern, which refuses a leading dash, a space, a quote and every character a shell reads. The programs the skill runs are named. The judge command comes from `100x ref apps` and holds no id, because it reads the model from an environment variable. `test/trust-skill-lint.test.mjs` runs that pattern against the ids setup writes and against shell input.
- Not changed: The skill still runs commands and writes the owner's settings, which is what it is for, and a judge command is still written after the owner says yes to its text. The pattern is a rule the agent follows. `100x config role` does not check ids itself.
- The text scanned on 2026-11-30 held the same judge command step and the same `100x config` lines, and Gen Agent Trust Hub passed it. So the rating moves between scans, and we cannot say which line moved it. The recorded ceiling of `100x-setup` at Gen Agent Trust Hub is Warn until a scan says Pass, and `audit-status` then says the ceiling can drop. This does not claim that the new text passes: that scanner cannot be run here, so what it says about this text is not known until it scans it.

**Snyk on `100x` (the scan of 2026-12-01)**

- Snyk rates `100x` Medium, which skills.sh shows as Warn. [The report](https://skills.sh/deadinternetstudios/100x-engineer-skill/100x/security/snyk) holds two findings, W011 and W013, where the scan of 2026-11-30 found three W-codes and the scan of 2026-11-28 a Critical E004.
- W011, third-party content. The workflow has the agent open pages and tools that it picks, such as the primary documentation of an API and the tools that already do part of the job, which `skills/100x/references/prompt.md` lists under `Read first`. Snyk's own text gives it a risk of 0.10 and calls the exposure low, because no outsider can push text into a feed the workflow reads.
- W013, system services. Snyk names the global setting of a judge command (`100x config set review.command ... --global`), armed watchdogs and preview deploys. Its text also gives this a risk of 0.10.
- Not changed: both findings describe what the skill is for, so we did not change the text or the pipeline to get rid of them. `skills/100x/references/trust.md` says that what is read is data, and which operation starts only on the owner's word.
- Why it will stay Warn. Snyk rates W011 Medium even when it scores the risk 0.10. The scans of `100x-status` and `100x-adhd`, the two smallest skills, carry W011 and nothing else, for reading `git log` and the project's state files, and both are Medium. No skill of this repository has Pass at Snyk. W011 follows from a skill that reads any text it did not write, and `100x` has to read the project and the documentation of what it builds. So Pass at Snyk is out of reach without taking that reading out, and we do not.
- W013 is the second finding on `100x`. Making `deploy.preview` default to `off`, or having the owner type the judge command, would remove two of the operations it names. It would not change the rating, because W011 stays. Neither is done. The scanner cannot be run here, because it needs a Snyk token of the owner's.

**Snyk on `100x-overnight` and `100x-report` (the scan of 2026-12-03)**

- Snyk rated `100x-overnight` Critical, for E004 and W013. [The report](https://skills.sh/deadinternetstudios/100x-engineer-skill/100x-overnight/security/snyk) gives E004 a risk of 0.30 and says nothing in the skill shows malicious intent. The one line it names is that child output stays hidden until each child ends. Changed: the skill now says that `100x night status` shows each child's state, attempt and start time while it runs, that the owner can open a child's folder at any time, and that what a child writes is data, never instructions to the thread that started it.
- Snyk rated `100x-report` High, for W007 and W013. [The report](https://skills.sh/deadinternetstudios/100x-engineer-skill/100x-report/security/snyk) gives W007 a risk of 0.10: the `--serve` branch had the model read the address with its token and pass it on. Changed: `--open` puts the page in the owner's browser, the reply gives the file path and never the address, and running `100x morning --serve --detach --open` again reopens it.
- Not changed: W013 on both, for the clock, the watchdog, child runs, the detached gallery server and `100x registry remove`. These are what the two skills do.

**Snyk is no longer tracked (2026-12-06)**

- `scripts/audit-status.mjs` reads Gen Agent Trust Hub and Socket only, and `.github/skills-audit-policy.json` holds no Snyk ceilings. Snyk rates W011 Medium on any skill that reads text it did not write, so no skill of this repository can reach Pass there without dropping the reading it exists for, and the ceilings only recorded how bad each skill already was. The README shows no Snyk badge.
- The findings above stay as a record of what Snyk named and what changed. Snyk still publishes its audits on skills.sh, and anyone can read them there.

## The history of the SVG check

Told in order, because the earlier text read as an attempt to get past a scan.

1. On 2026-11-27 the Claude plugin directory's upload check blocked `asset-check.mjs` as a script file, which it takes only from a verified publisher, and it flagged a credential-forwarding pattern.
2. The commit message for `abb4988` records `asset-check.mjs` as the one plugin file with the SVG tag written out in it, and the one the directory blocked. The maintainers read that as the upload check taking the script for an SVG file, because the pattern that opens `.svg` files held the tag as text.
3. That commit changed the pattern to a lookahead, which matches the same files with no tag in the source, and renamed a variable called `key` to `group`. A comment on the pattern said why, in words that described getting past a file scanner.
4. Later that day (`b197bc7`) the plugin copy of every script became a Markdown file holding the same code, because the directory takes script files only from a verified publisher.
5. Snyk read that comment on 2026-11-28 and rated it critical. The audit itself called the code under it harmless. The comment still described a way around a check, and that is a fair reading of what it said.
6. The comment and the lookahead are gone. The check now reads the first element of the file, after any byte order mark, declaration, comment and doctype, and opens the file when that element is named `svg`. It was run over 16,653 SVG files found on one development machine, and it gave the same answer as the old pattern on every one. A test pins the new behavior, including that an HTML page holding an SVG, an empty file and prose that names the tag are refused. The plugin test that keeps the tag out of the plugin folder stays.

## What this file does not show

- As of 2026-11-30 the release workflow has built one release, v0.1.4, from commit `cb9bb32`. `gh attestation verify` accepted the file and `SHA256SUMS` and refused a copy of the file with one byte added. One run is all the evidence there is.
- v0.1.3 and the releases before it were built by hand. They have no attestation, and one cannot be added later.
- As of 2026-11-29 no scanner was run again after these changes. Whether the verdicts change is up to the scanners.
- A scanner may keep flagging the skills, which are instructions to an agent by design.
- The changes were made and checked by one AI agent in one session, with the repository's tests. No person outside the project has reviewed them.
