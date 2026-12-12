# Formal verification

How 100x pulls checkable properties out of software, checks them, and keeps them true. Back to the [README](../README.md).

## The idea

You cannot formally verify an arbitrary program as a whole. You can pull formally checkable properties out of almost any software that is well defined enough to describe. So 100x does not try to prove the whole app. It cuts the work into small blocks, states six kinds of property for each block, checks them, then checks the blocks together.

## The six properties

For a tip splitter, one block:

| Ask | Example |
|---|---|
| State | a bill in cents, a number of people, a tip percent, and either no result yet or one share per person |
| Transitions | set the bill, set the people, set the tip, compute |
| Preconditions | compute needs a bill of at least one cent and at least one person |
| Postconditions | after compute, the shares add up to the bill plus the tip, one share per person |
| Invariants | no share is negative, and two shares never differ by more than one cent |
| Liveness | from any state with a valid bill and people, a result is eventually computed, if the caller keeps asking |

Each one has to be something that can be false. "Money is handled correctly" is not a property. "Shares add up to the bill plus the tip, to the cent" is.

## The checker

`skills/100x/assets/property-checker.mjs` is a small explicit-state checker with no dependencies. You give it a model: the start state, the steps with their preconditions and postconditions, the invariants and the liveness lines. Each step calls your project's own function. The checker then:

- visits every reachable state and checks the invariants on each
- runs the real function on every allowed case and every refused case. It fails when the code and the spec disagree about when a step may run (the `guard` lines). The model says how a refusal looks: an error (`refuses: 'throw'`), the state back as it was (`'unchanged'`), or either
- checks each postcondition on every step it finds. A postcondition is one function or a list of clauses
- asks two questions about the model itself:
  - `values:<step>` fails when the values a step is tried with leave out a zero, a negative, a fraction or a value past a limit. A value counts in the states where the step can run, because a refusal in a state where nothing is allowed says nothing about the value. A null, an undefined or a word that the model refuses is a probe of the type test: it does not count, and it does not switch the question off, so the numbers of the list are still asked about. A step that the model lets take a word is not a step on numbers, and these questions are not asked of it
  - `pinned:<step>` fails when a step changes a field and every check would still pass with another value in it. It asks about a sample, not about every value: up to eight others for each field, the neighbours of the one the step made and the numbers and words that the postconditions and the invariants write out. So its pass is `sampled`, and the result says how many values it was asked against
- reports a deadlock, and any step that was never possible
- decides each liveness line under a named fairness: every step that stays possible is eventually taken
- prints the shortest steps to a failure

If the search stops at a limit, it says BOUNDED and decides no liveness line.

To watch it work, run the example the file ships with: `node skills/100x/assets/property-checker.mjs`. It checks a small order workflow, prints one line per check and exits 0. Copy the file, take the `Number.isInteger` test out of the function `pay` in the copy and run the copy. It exits 1 with `FAIL guard:pay`, naming `pay(1.5)`. That was issue 26: the old example never tried a fraction, so it passed.

The checker follows a step that the code accepts against the model, and marks it with a `!`. The invariants then judge what the code really does. A missing guard can open an endless set of those states, such as a payment that may be negative. The checker follows 2000 of them (`MAX_OFF_MODEL`), says BOUNDED, and still fails `guard:<step>` with the value that got through. A long run prints a progress line on stderr every 15 seconds. `PROGRESS_SECONDS` changes that, and 0 turns it off. A limit that is not a number stops the run with exit 2 and says which one, so a typo in `MAX_STATES` cannot turn into a run with no limit.

A postcondition or an invariant that throws is a failed check, and its message names the error. A `pre`, `params`, `init`, `terminal` or liveness test that throws, or a model of the wrong shape, stops the run with exit 2 and says where, since nothing after it could be trusted.

The two questions about the model fail by default, because a gap that nobody sees is the expensive kind. Each has a way out that costs one sentence, and the run prints that sentence with the result as an assumption. The three ways out:

- `leavesOut` on a step, for the values
- `free`, for a field the invariants judge
- `pinned` on a step or on the model, when its steps only build input

A bare `true` or `false` in place of the sentence stops the run with exit 2.

## What a pass can hide

A check that passes says little until you have seen it fail. [Plain Reckoner](https://plainreckoner.com/blog/100x-engineer-skill-formal-verification-test/) tested this skill from outside. Its report planted 92 single-edit defects in a run of 100x, and the checks caught 85 and missed 7. It also traced one miss to the shipped example. That example let a fractional payment through and never tried one, so removing its `Number.isInteger` test still passed ([issue 26](https://github.com/DeadInternetStudios/100x-engineer-skill/issues/26)). The seven came in three shapes.

| What passed | Why | What now catches it |
|---|---|---|
| Two defects | the values that expose them were never tried | `values:<step>` names the kinds a list is missing |
| One defect | no postcondition named the status that a step changes | `pinned:<step>` names the field and a value that would pass, and the example has one clause per field |
| Four defects | a silent no-op counted as a refusal | `refuses: 'throw'`, which the example now says |

The measure is a command anyone can rerun. Keep a copy of the example in a project as `verify/check.mjs`, with a row called `order` that runs `node verify/check.mjs`. Then `100x verify mutate order --file verify/check.mjs --lines <from>-<to>` plants every single edit it can make between the line `The implementation under test` and the line `The model`, and runs the row's command on each:

| Checker | Planted | Caught | Alive |
|---|---|---|---|
| as 0.1.4 shipped it | 95 | 77 | 18, among them the whole-number test of issue 26, a part payment that cancels the order, and the refusals turned into a quiet return |
| this version | 95 | 95 | 0 |

`test/property-checker-strength.test.mjs` holds both rows. The first row runs a frozen copy of the 0.1.4 file from `test/fixtures/`. Read the second row with care. The example's author knew its 18 survivors first, so 95 of 95 shows that those holes are closed and says nothing about the holes nobody has found. Measure the checker of a project you did not write.

### Six steps

1. **Read the values you try.** A guard is checked only against a value somebody listed.
2. **Write one postcondition for each field a step changes.**
3. **Say how a refusal fails.** A model that says nothing accepts a function that quietly hands the state back.
4. **Keep a few whole-result tests.** A model proves the code against the model. A test that compares a whole result with a literal catches the field nobody modelled.
5. **Read the evidence files.** A failing run typed by hand is as easy to write as a real one.
6. **Run the measure and read every survivor.**

The option names and the command for each step are in [the skill's guide](../skills/100x/references/properties.md).

A project keeps the checker it copied. It meets `values:` and `pinned:` only when you replace everything below the `// ---- ENGINE.` line of its copy with the same part of `skills/100x/assets/property-checker.mjs`. Its old model then fails until each field has a clause, or a sentence that says why not.

`100x verify status` names each check file that carries an older engine than the skill ships. It lists the rows that run on that file and says what the newer engine adds. It is a note and not a failure, because an old copy keeps checking what it checked.

### `100x verify mutate`

```text
$ 100x verify mutate order --file verify/check.mjs --lines 51-76
mutate order
files verify/check.mjs (lines 51 to 76)
planted 95 edits, every one this command can make here.
killed    95. The check failed on a planted defect.
survived  0. The check passed with the defect in place.
invalid   0. The edit left code that does not parse, so it was not run.
score     95 of 95 caught of the defects that ran, 100%.
```

It copies the project into the temp folder, once for each of `--jobs`, and plants one edit at a time in a copy. The tool does not touch the project's own files. A copy holds the files git lists (the tracked ones and the untracked ones that git does not ignore), with `node_modules` linked. A check that reads a file that git ignores is red in the copy and green in the project, and the refusal names the ignored files that the copy lacks. `--keep` leaves the copies in place and the report says where, so that one defect can be run by hand. Delete that folder afterwards.

The edits are the ones a person makes by hand:

- a comparison turned over
- `&&` for `||`
- a number off by one
- a test dropped from a chain
- an `if` that is always true or false
- a `throw` deleted or turned into a quiet `return`
- a quoted word swapped for another that the same lines use

It runs the row's command on each copy with a time limit: three times the clean run plus five seconds, and `--timeout` changes it to any whole number of seconds from 1 to 600. A defect counts as killed when the command exits non-zero, times out, prints a `FAIL` line, or reports BOUNDED against an `exhaustive` row. A defect that was caught only by the timeout counts as caught, as it does in other mutation tools, and the report prints the score without those defects beside the score. `--min` goes by the lower one. It refuses to measure when the command is red on the code as it is.

It prints a line on stderr about every five seconds: the defects run so far, how many are alive, and the seconds since it started. A report with survivors ends with a `next.` line that says what to do with them. The exit code is 0 until you pass `--min`, because only a reader can tell a gap from an equivalent edit.

It writes three things in the project, and only these.

- The report of every defect goes to `verify/mutation/<id>.txt`.
- The first defect the check caught becomes `verify/red/<id>.txt`. A header holds the command, the defect, the exit code and a digest of the output. `status` refuses the file when it names another command, or when someone edited the output.
- A line goes to `verify/history.tsv`.

A failing run that someone typed stays in place unless you pass `--replace-red`.

The output in `verify/red/<id>.txt` is the end of the run: 200 lines at most, 20 KB at most. The tool writes the places it puts in a check's way as words before it cuts. The copy and the project that its `node_modules` links to are `<project>`, the folder above the copy and the system's temp folder are `<tmp>`, and the home folder is `~`. The file then reads the same on every machine and names none of those folders. Whatever else a check prints, such as the name of the machine or the folder of the node binary, is kept as printed.

`100x verify mutate --all` measures every row of the ledger and writes one more report, `verify/mutation/_all.txt`. The report holds:

- a table from the weakest check to the strongest
- every survivor of every run
- the rows it could not measure, and why: waived, no JavaScript or TypeScript to edit, or a red check

Rows with the same command, the same covered code and the same level are one run. Each of them still gets its own report, history line and failing run, so no row rests on a file made for another. It takes `--max`, `--seed`, `--jobs`, `--timeout`, `--min` and `--replace-red` as one row does. It runs the command of every row on copies, so a long ledger takes the sum of those runs, and `--max` and `--jobs` shorten it. The exit code is 1 when a check is red as it stands or a run scores under `--min`.

What it cannot show:

- **Equivalent defects.** An edit that changes nothing a person could see, such as `>=` for `>` where the two never differ, survives for a good reason. Only a reader can tell a gap from an equivalent, so the report lists every survivor and counts none as a miss.
- **A sample.** The tool plants at most 300 edits, chosen by `--seed`, and the same seed picks the same ones. A count is about the defects planted and nothing else.
- **Single edits.** The tool does not measure a defect that needs two edits at once.
- **A busy machine.** A defect that runs past the time limit counts as caught. On a busy machine that can add to the count, so the report names how many were caught by a timeout and what the score is without them, and `--min` goes by that score. `--timeout` raises the limit.
- **Other languages.** The automatic edits read JavaScript and TypeScript. For any other language, `--edits <file>` takes a list of `{ "file", "find", "replace", "why" }` that you wrote, and the tool runs and counts those.
- **Whether the model says the right thing.** The measure shows what the check misses in the code. A model that states the wrong promise passes it.

## Blocks and the system

A block is a small piece of software with a clear contract: what it needs, and what it guarantees. 100x gives each block its own ledger row and its own failing run on a planted bug. Then it checks the whole:

1. **The seams.** Where block A hands a value to block B, A's guarantee has to meet B's precondition. In the system model this is B's `pre` and a guard line, so a disagreement fails as a named property.
2. **The system model.** One model whose steps call the real functions of several blocks in the order the product uses them. The checker visits every state of that model, so a bad interaction between blocks shows up as a short list of steps.
3. **A row for the system.** The system model is one more ledger row that covers every block it calls, so a change to any of them makes it stale.

What this does not do: it does not prove properties you never wrote down, and a system model leaves out what it does not model, such as concurrent callers, the clock or the network. The assumptions are printed with every result.

## The ledger

`verify/ledger.tsv` and `verify/history.tsv` live in the project, tracked by git, so they travel with every branch.

| Column | What it holds |
|---|---|
| id, kind, property | the name, which of the six, and one plain sentence |
| covers, covers_hash | the files or folders the property is about, and a hash of their contents |
| command, level | how to check it, and what the check really does: exhaustive, bounded or sampled |
| red | the failing run on a planted bug, which must hold a FAIL line. `100x verify mutate` writes it with a header that binds it to the command, and a file typed by hand is accepted and named as typed by hand |
| status, checked_at, commit | the last result, when, and at which commit |

A row is **holds** (green, current, and it has failed once on a planted bug), **stale** (the covered code changed after the last sync), **broken** (the last run failed), **unproven** (green but never seen failing) or **unchecked** (never run). A green run does not move the sync. Only `100x verify sync` does, and only after a green run on the code as it is now and a written note.

| Command | What it does |
|---|---|
| `100x verify status` | state of every row, exit 1 unless all hold. It also names a check file with an older engine than the skill ships |
| `100x verify cover <path>` | which rule covers this code, or NO RULE |
| `100x verify gaps` | every code file with no rule and no waiver |
| `100x verify add`, `run`, `sync` | record a property, run it, move its sync forward |
| `100x verify mutate` | plant single-edit defects in copies of the covered code, run the property's command on each, and say how many the check noticed. `--all` does it for every row. See above |
| `100x verify amend`, `retire` | change a promise on purpose, or drop it, with the reason in the log |
| `100x verify waive` | record that some code has nothing to state, with the reason |

`run` executes the command of each row, like `npm test` runs a script of package.json. `mutate` executes the same command many times on copies. Read the ledger of a project you did not write before you run either. `status`, `cover` and `gaps` run nothing.

`status` names the rows that hold on a failing run typed by hand, and `100x finish` repeats it as a warning. Such a run still counts, because most rows of most projects rest on one and nothing can tell it from a real one. Replace it with `100x verify mutate <id> --replace-red`.

The digest in a file the tool made shows an edit. It proves nothing about the person who made the file, so the ledger is evidence for a reader and not a signature.

## When there is no rule

Before an agent builds or changes code that carries logic, it runs `100x verify cover`. NO RULE starts the procedure. Write the six properties and check them with the checker or a tool that fits. Record each one, then show it fail on planted bugs with `100x verify mutate`. Code with nothing to state, such as layout or copy, gets a waiver and a reason. `100x finish` refuses an empty, stale, broken or never-failed ledger, and names the code each waiver excuses.

## Turning it off

It is on by default. Say `no verification` in the brief for one run, run `100x config set verify.enabled false --local` for one project, or `--global` for all of them. The `100x-mockup` mode skips it. When it is off, the report says nothing was verified.

## Other tools

The checker is the cheapest tool that can fail. When events can happen in a bad order across several actors, a model checker such as TLA+ fits better, and when a property must hold at every size, a prover does. The ledger takes any command, so those checks are recorded the same way. The procedure and the choice between them are in [the skill's guide](../skills/100x/references/properties.md).
