# The agy judge command

The one command line in this repository that is deliberately kept out of the skill, and why. Back to the [README](../README.md).

## Why it is not in the skill

`skills/100x/references/apps.md` documents how a judge starts in each app, and `100x ref apps` prints it, so `100x-setup` can write the command word for word. The Antigravity CLI is the exception. The only write rule its version 1.4.5 honored was `write_file(*)`, which is every file the account can write, and its command rules did not narrow the shell. A skill is a page an agent reads and may act on, so the skill names the risk and points here instead of printing a line that grants every file.

## What the runs measured

Run against `agy` 1.4.5 on macOS, with the flags read from `agy --help`.

- No path-scoped write rule was honored. `write_file(<absolute path>)`, the form the app documents for its own access grants, was refused for a file, a folder, a folder with a trailing slash and a `**` under it, and so were `.100x/**` and `**`.
- The command rules did not narrow the shell. With only `command(git diff)` allowed, the judge ran `git log`, `git status` and `ls /`. A `deny` rule did take effect: a denied file stayed unchanged while `write_file(*)` was allowed.
- `--mode plan` refuses writes, so a judge that has to write its findings file cannot use it, and `--sandbox` did not stop the write in the runs checked.

So a judge started this way runs with the owner's permissions and can run commands the allow list does not name. Use `claude`, `codex` or `gemini` as the judge when one of them can act on that account.

## The line

Run it on a project the owner wrote, in a checkout that can be thrown away, and in a container or on a machine that holds no credentials when somebody else wrote the project. It is not a sandbox.

```sh
agy -p "$X100_TASK" ${X100_MODEL:+--model "$X100_MODEL"} ${X100_EFFORT:+--effort "$X100_EFFORT"} --mode accept-edits --settings "{\"permissions\":{\"allow\":[\"write_file(*)\",\"command(git status)\",\"command(git diff)\",\"command(git log)\",\"command(npm test)\",\"command(npm run build)\",\"command(npm run lint)\",\"command(100x shots)\",\"command(100x text lint)\"]}}"
```

Write it by hand, once:

```sh
100x config set review.command '<the line above>' --global
100x config role review --model gemini-4-neon --option effort=high --global
```

Set the model as its family id when you also set an effort. An id that carries the level, as `agy models` lists them, and `--effort` in the same run make the app refuse: `--model gemini-4-hydrogen-high conflicts with --effort=low`.

The weekly allowance is one more reason a backup judge on the same account cannot save a run. When it is spent, `agy` exits 3 before reading the task, and `100x review-run --fallback` re-runs this same command with the backup model on that same account, so the backup fails the same way. A backup that has to survive a spent allowance is another app's command, set as `review.command` before the run.

Nobody has run a full review through this command yet.
