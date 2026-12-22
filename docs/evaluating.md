# Evaluating a skill

Three kinds of evidence, in the order you write them (ADR-0004).

## Contents

- [1. Output quality: evals/evals.json](#1-output-quality-evalsevalsjson)
- [2. Triggering: train and validation queries](#2-triggering-train-and-validation-queries)
- [3. Library: shadowing between skills](#3-library-shadowing-between-skills)
- [4. Recording the benchmark](#4-recording-the-benchmark)
- [5. Control on a new model](#5-control-on-a-new-model)
- [6. One sentence instead of the skill](#6-one-sentence-instead-of-the-skill)
- [When to re-run](#when-to-re-run)

## 1. Output quality: evals/evals.json

Format shared by the [agentskills.io eval guide](https://agentskills.io/skill-creation/evaluating-skills),
Anthropic's skill-creator and NVIDIA SkillEvaluator:

```json
{
  "skill_name": "reviewing-patches",
  "evals": [
    {
      "id": 1,
      "prompt": "can you review this before I merge? it's the retry fix",
      "expected_output": "Verdict with each finding verified against the diff",
      "files": ["evals/files/retry-fix.patch"],
      "assertions": ["Every finding cites a line of the patch"]
    }
  ]
}
```

- At least three cases: casual, precise, edge case. Input files go in `evals/files/`.
- Write them before `SKILL.md` and run them without the skill first.
- Add `assertions` once you have seen real outputs; each must be checkable.

Run them with `npm run evals` (below), with Anthropic's skill-creator, or by hand
following the agentskills.io guide: each case runs with the skill and without
it, in a `<skill>-workspace/iteration-N/` folder that git ignores. The run
produces a `benchmark.json`.

### Running them with Claude Code

```bash
npm run evals -- <skill> --workspace <dir> --only 1,2 --allow-exec
npm run evals -- <skill> --stage status
```

`--workspace` is the folder that the skill's `evals/build_workspaces.sh` builds
when its prompts name `WORKSPACE/<case>`.

How each review runs:

- Each review is one `claude -p` process in a throwaway copy of its case.
- `with_skill` installs the skill in that copy and asks for it by name.
  `without_skill` turns every skill off (`--disable-slash-commands`).
  The runner refuses a run in which other skills were loaded.
- Runs read neither your CLAUDE.md files nor your auto memory, and write
  nothing to them.
- Tools are limited to reading, git and, with `--allow-exec`, the project's
  tests. Package installs, the web and `git push` are denied.

Once every review of a case is done, one blind grader per case scores the
shuffled replies against `expected_output` and `assertions`. It also labels
every finding as matching a known issue, valid or invalid. The last stage
writes `benchmark.json` and `summary.md` for `npm run benchmark:record`.

**On a subscription.** These runs count against the plan's 5-hour and weekly
limits, like any other Claude use. The runner is built to be split:

- Every finished run is saved at once and never run again.
- A usage-limit rejection discards only the run in progress and exits with
  code 3. The same command resumes after the reset.
- The runner stops before starting a new run once the plan reports `--stop-at`
  percent of a window used (default 80). `--max-runs` caps a batch.
- An iteration records its model, effort, skill version and options in
  `iteration.json`. Each later batch must use the same ones, so batches add up
  to one measurement. The number of runs may differ: every case weighs the same.
- `--model opus` is resolved by the first run. Later batches ask for that exact
  model, even if the alias has moved, and any other model is refused.
- Background commands are off, so a run ends with its review. The raw events of
  every call are kept in `streams/`.
- Files that a partial clone left on the server are downloaded before the first run
  of a case.

One run per case is the default. To be more certain, add cases rather than runs
(ADR-0010).

Run reviews in batches of cases with `--only`. Start with the smallest batch,
and check your usage page before and after it: what that batch used tells how
many cases the next window can hold. Each skill's `evals/` folder can document
its own batches.

With `ANTHROPIC_API_KEY` set, the same runs are billed to the API instead of
the plan. Set it only for the command (`ANTHROPIC_API_KEY=... npm run evals ...`),
or every Claude Code session on that shell bills the API.

## 2. Triggering: train and validation queries

`evals/train_queries.json` and `evals/validation_queries.json`:

```json
[
  { "query": "is this diff safe to approve? attached the .patch", "should_trigger": true },
  { "query": "write a commit message for these changes", "should_trigger": false }
]
```

- About 20 queries in total, half each way, split about 60/40. Never the same
  query in both files (SKL-015).
- Should-not-trigger queries are near misses that share words with the skill, not
  unrelated requests.
- Improve the description using train failures only; use validation to check
  that the change generalises.

```bash
npm run triggers -- skill reviewing-patches --split train
npm run triggers -- skill reviewing-patches --split validation
```

The runner installs only that skill in a throwaway project, runs `claude -p`
three times per query with an empty `CLAUDE_CONFIG_DIR` (so your own skills
cannot answer) and reports the trigger rate against a 0.5 threshold. It needs
`ANTHROPIC_API_KEY` and spends one short agent turn per run. `--agent fake
--fixture <file>` replays recorded answers instead.

## 3. Library: shadowing between skills

```bash
npm run triggers -- library
```

Installs every skill and runs every skill's queries. A should-trigger query
that its owner misses while another skill takes it is reported as shadowing,
and the run fails. Run it whenever a pull request changes a description or adds
a skill; REPO-006 warns earlier, on word overlap alone.

## 4. Recording the benchmark

```bash
npm run benchmark:record -- reviewing-patches \
  reviewing-patches-workspace/iteration-3/benchmark.json
npm run catalog
```

A benchmark that another tool produced also needs `--model <id> --runs <n>`.

This writes `evals/benchmark.json` with the date, model, agent and its version,
effort, runs, number of cases and skill version, and checks that the delta matches the two
configurations. The README shows the delta. A skill becomes `stable` only with
a positive delta for its current major.minor (SKL-016).

## 5. Control on a new model

```bash
npm run evals -- reviewing-patches --workspace <dir> --baseline-only --model <exact id>
```

Runs each case once without the skill, grades it and compares it with the recorded
benchmark. It answers `outgrown`, `gap` or `unclear`, with the next step (ADR-0010).
Use the same `--allow-exec` as the recorded benchmark. The benchmark must hold the
precision of both sides to answer `outgrown`.

## 6. One sentence instead of the skill

```bash
npm run evals -- reviewing-patches --workspace <dir> --iteration <new number> \
  --reuse-skill-runs <iteration> --note "Check each finding in the code."
```

A skill must beat not only the model alone, but also the sentence that anyone would
add to the request. This runs each case once with that sentence and no skill. It reuses
the reviews already written with the skill, and one blind grader compares both.
Write the decision rule before the run. Do this first, before writing the skill
(ADR-0011).

## When to re-run

- Minor or major version: re-run evals and record a new benchmark.
- New model that you adopt: run the control above, and both sides only if it is
  `unclear`. Do not test models you do not use.
- A failure in real use: add it as a case. No re-run is due until the skill changes.
- Description change: re-run trigger evals for that skill and the library run.
