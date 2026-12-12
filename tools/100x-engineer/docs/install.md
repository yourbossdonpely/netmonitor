# Install, in full

The short version is in the [README](../README.md#install). To install one file with a checksum you can read first, go to [Install a pinned release](#install-a-pinned-release). This page has every option and every file the installer touches.

100x is two parts. The skills are folders an agent reads. They call one command line tool, `100x`, for what a prompt cannot do: the clock, the screenshots, the judge, the checks and the report. Both parts are in this repo. You need Node 22 or newer. Playwright is found in the project or in `~/.100x`. If neither has it, `100x browsers` installs it into `~/.100x`.

There are three ways in. The first gives you everything and is the one this repo is tested on.

### From a clone

Clone or download this repo, `cd` into it, then run the installer:

```bash
./scripts/install.sh --dry-run   # preview
./scripts/install.sh
```

The installer makes symlinks, a few small files and the folders for them, and nothing else. It never writes through a symlink it finds in the way.

- `~/.100x/` with the CLI link in `bin/`, `repo` (where this checkout lives), `config.json`, `profile.md` and a record of what it made (`install.json`).
- `~/.local/bin/100x`, so `100x` works in any shell that has that folder on its PATH.
- One link for each skill in `~/.agents/skills`: `100x` and its modes `100x-mockup`, `100x-wrapup`, `100x-overnight`, `100x-report`, `100x-setup`, `100x-continue`, `100x-judge`, `100x-grind`, `100x-solo`, `100x-status`, `100x-adhd` and `100x-bakeoff`. 23 apps read that folder. The other 50 have a folder of their own, and `--also <id>` links it, as in `--also claude` or `--also windsurf`. `--also all` links every app whose folder is on this machine, which is the short way in when you use more than one. The installer names the apps it found and prints the command that reaches them. Every app, its folder and its call form: [harnesses.md](harnesses.md). Any other app takes the folder it reads: `--also-dir <folder>`. For an agent that opens a repository and never your home folder, `100x install --project` copies the skills into `<dir>/.agents/skills`, and `--project --project-apps claude` copies them into the folder that app reads there as well.
- One more link, for the helper skill `unslop-text`. It points at the pinned copy in `vendor/`, and the run uses it as `100x text`. A link you made to your own copy is kept unless you pass `--force`. Pass `--unslop-text <dir>` to link a checkout, or `--no-unslop` to skip it. An older install that linked `unslop-design` loses that link the next time you run the installer, and gets back the one you had made before.

Run it again any time. It reports `unchanged` for what is already right. It never replaces a real folder or file, and it replaces a link that points elsewhere only with `--force`. A `git pull` in this repo updates the install because everything is a link.

### Install a pinned release

Each release has one file, `100x-engineer-skill-<version>.tgz`. This page names the SHA-256 of the current one, so you can check it before npm runs anything from it. No clone is needed.

- Version: `0.1.8`
- SHA-256: `de36d8e807046b9cfa96eeb0780e8398fbc2b232a0294284952c487565afa588`

On macOS and Linux:

```bash
curl -fsSLO https://github.com/DeadInternetStudios/100x-engineer-skill/releases/download/v0.1.8/100x-engineer-skill-0.1.8.tgz &&
echo "de36d8e807046b9cfa96eeb0780e8398fbc2b232a0294284952c487565afa588  100x-engineer-skill-0.1.8.tgz" | shasum -a 256 -c - &&
npm install -g ./100x-engineer-skill-0.1.8.tgz &&
100x install
```

The check prints `100x-engineer-skill-0.1.8.tgz: OK`. Each line runs only if the one before it worked, so a wrong checksum stops the chain and nothing is installed. If the check fails, on either system, delete the file and download it again. If it fails a second time, do not run it, and open an issue.

On Windows, in PowerShell:

```powershell
curl.exe -fsSLO https://github.com/DeadInternetStudios/100x-engineer-skill/releases/download/v0.1.8/100x-engineer-skill-0.1.8.tgz
if ((Get-FileHash .\100x-engineer-skill-0.1.8.tgz -Algorithm SHA256).Hash -eq 'de36d8e807046b9cfa96eeb0780e8398fbc2b232a0294284952c487565afa588') { npm install -g .\100x-engineer-skill-0.1.8.tgz; if ($LASTEXITCODE -eq 0) { 100x install } } else { Write-Error 'The checksum does not match. Nothing was installed.' }
```

The install line puts the tool on your PATH, with the skills inside the package. `100x install` does what the installer above does, from there. To update, install the newer release the same way, with the checksum this page names for it, then run `100x install` again. `npm update -g` does not look for releases, because the package came from a file.

The release workflow can also publish the same file to npm, with provenance, once the owner turns that on. Until the package is on npm, the commands above are the way to install it. When it is, `npm view 100x-engineer-skill dist.integrity` shows the hash npm holds, and the package page on npmjs.com links the provenance to the workflow run and commit that built it. To check the signatures yourself, install it into an empty folder (`npm install 100x-engineer-skill`) and run `npm audit signatures` there; that command does not check global installs.

What 100x downloads later is pinned too. `100x browsers` installs Playwright 1.65.1 and `100x helper setup` installs `@cursor/sdk` 1.4.2. The tool holds an exact version and the npm integrity hash (SHA-512) for every package in both: Playwright and playwright-core, and the SDK with its dependencies, its zod peer and the platform package for your machine. It asks npm for each of them by exact name, so a range that the SDK publishes cannot pick a newer release. It installs with package scripts off (`--ignore-scripts`), so nothing from a package runs during the install, and checks every hash right after. Only then does it run a browser download or the helper. On a mismatch it deletes the package from `node_modules`, from the prefix's `package.json` and from both lockfiles, so a later install cannot bring it back, and stops. The browser build is the one that Playwright version names.

### Check where a release was built

The checksum says the file is the one this page names. It does not say who built it. A release built by the [release workflow](../.github/workflows/release.yml) also carries a signed build provenance attestation, made by GitHub's `actions/attest-build-provenance` for the file and for `SHA256SUMS`. It records which workflow, in which repository, built the file from which commit. With the GitHub CLI:

```bash
gh attestation verify 100x-engineer-skill-<version>.tgz \
  --repo DeadInternetStudios/100x-engineer-skill \
  --signer-workflow DeadInternetStudios/100x-engineer-skill/.github/workflows/release.yml
```

It reports where the file came from, and exits with an error when no attestation matches. A file you changed, or one that another repository or workflow built, does not match. The commit is in the attestation: add `--format json` to read the whole verified result.

Since 0.1.4 the release also holds the attestation as a file, `100x-engineer-skill-<version>.intoto.jsonl`. Download it next to the tarball and the command below checks the file against it, still requiring that the release workflow made it.

```bash
gh attestation verify 100x-engineer-skill-<version>.tgz \
  --repo DeadInternetStudios/100x-engineer-skill \
  --signer-workflow DeadInternetStudios/100x-engineer-skill/.github/workflows/release.yml \
  --bundle 100x-engineer-skill-<version>.intoto.jsonl
```

The file for 0.1.4 was added to that release after it was published. It is the attestation the workflow made when it built that release, taken with `gh attestation download`.

What it proves: this file was built by that workflow from that commit. What it does not prove: that the code at that commit is safe or reviewed. It is the same provenance claim any other release makes, and the code is public so you can read it. Releases built by hand have none. That is every release up to and including 0.1.3, and for those the command fails, usually with an HTTP 404 error. Use the checksum above.

The workflow builds with `npm pack` and refuses to publish a file whose SHA-256 differs from the one on this page. [SECURITY.md](../SECURITY.md) says what is checked and what is not.

### Link from a copy of the package

The installer links the skills and the `100x` command to the folder it runs from. From a clone, or after `npm install -g`, that folder stays. A launcher's cache does not. `npx` unpacks a package into npm's cache (`<npm cache>/_npx/<hash>/node_modules/<package>`) for one run, and `rm -rf ~/.npm` or a cleaner app empties it, so links into it would point at nothing. When the installer sees that it runs from there, it copies the package to `~/.100x/pkg` (inside `X100_HOME` when you set one) and links from there. The skills, the `100x` command and `100x doctor` all read that copy, and they keep working after npm's cache is gone.

The installer detects `npx` by itself. `pnpm dlx` runs the code from pnpm's own store, at a path that does not say it is a cache (measured), so it needs `--copy`, and so do `bunx` and `yarn dlx`. `--copy` does the same from a clone, which links the skills to a copy of the package and not to the clone. This page does not tell you to install through a launcher: the release above is the one that is checked against a checksum.

The copy holds what npm publishes (`package.json`, the README, the LICENSE and the folders listed in `files`) and nothing else. It is swapped in as a whole, so `pkg` is the old package or the new one and never half of either. If the copy fails, the install that was there stays as it was, and the message says why. Two installs at once take turns.

To update, run `100x install --copy` from the newer release. The copy is replaced in place and the links, which point at `~/.100x/pkg`, do not change. Run it again with the same package and everything reports `unchanged`. A file you edit inside `~/.100x/pkg` is gone after the next update. Keep your own changes in `~/.100x/config.json` and `~/.100x/profile.md`, which an update leaves alone, or install from a clone, which you can edit and `git pull`.

To remove it, run `100x install --uninstall`. It removes the copy and, when the install made `~/.100x`, the folder too. A `pkg` the install did not make is left alone.

An install that an older `npx` run made links into npm's cache itself. `100x doctor` says so (`npx cache`, a warning), and `100x install --copy --force` moves it to the copy. Without `--force` the installer leaves those links alone, as it does for any link that points somewhere else, and says `Not finished`. `100x install --uninstall` does not give a link into the cache back.

What has not been measured: Windows, `bunx` and `yarn dlx` were not run, and `npx` was run against an offline tarball, not against the registry.

### On Windows

The same ways work in PowerShell, cmd and Git Bash. Three things differ.

- **A POSIX shell.** The commands you set for a judge or a prototype, such as `review.command`, are written for `sh` with `$VARIABLES`. 100x runs them with the `sh.exe` that Git for Windows installs. It looks on PATH and in the usual Git folders, and `X100_SH` names another one. Claude Code needs Git for Windows too, so you probably have it already.
- **Links.** Windows lets only an administrator, or a machine in Developer Mode, make a symlink. The installer tries one and, when Windows refuses, makes a junction for each skill folder, which the agent apps read the same way. The `100x` program is two small launchers that run `node` on this checkout, `100x.cmd` for cmd and PowerShell and `100x` for Git Bash. The installer says which kind it made. `100x doctor` counts all three as installed, and `--uninstall` removes them. `X100_NO_SYMLINK=1` asks for the junction and launcher path even where symlinks work.
- **Folders.** The launchers go to `%USERPROFILE%\.local\bin`, which is not on PATH until you add it in Windows Settings (search for "environment variables"). `npm install -g` puts `100x` on PATH by itself. Playwright keeps its browsers in `%LOCALAPPDATA%\ms-playwright`.

A `git pull` in this repo updates the install, because the junctions and launchers point at this checkout.

### With skills.sh

[skills.sh](https://skills.sh) is a directory of skills and a command line tool, `skills`, that copies them into the apps you use. There is nothing to submit: a repo is listed once people install it with that tool.

```bash
npx skills add DeadInternetStudios/100x-engineer-skill --skill '*' -g   # all thirteen skills, copied into your global skills folder (-g, or `100x install` does not see them)
npx skills add DeadInternetStudios/100x-engineer-skill --list         # what is in the repo, installing nothing
npx skills update -g                                                  # bring the copies up to date
```

The `skills` tool installs skills and nothing else, so the `100x` tool still has to come from one of the two ways above. Run `100x install` after it: it sees the copies, reports `present`, and does not touch them. `100x doctor` says whether each copy holds the same files as the checkout the tool runs from, because a skill written for a newer tool can call a command an older one does not have.

Every skill is complete in its own folder, so one installed alone is not broken. It names the other skills by their names and prints the guides they share with `100x ref <name>`, and `100x validate` fails on any skill that points at a file outside its own folder. The `skills` tool counts installs anonymously. `DISABLE_TELEMETRY=1` turns that off.
