# Evaluating a skill

Three kinds of evidence, in the order you write them (ADR-0004).

## Contents

- [1. Output quality: evals/evals.json](#1-output-quality-evalsevalsjson)
- [2. Triggering: train and validation queries](#2-triggering-train-and-validation-queries)
- [3. Library: shadowing between skills](#3-library-shadowing-between-skills)
- [4. Recording the benchmark](#4-recording-the-benchmark)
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

Run them with Anthropic's skill-creator (or by hand following the agentskills.io
guide): each case runs with the skill and without it (or against a snapshot of
the previous version), in a `<skill>-workspace/iteration-N/` folder that git
ignores. The run produces a `benchmark.json`.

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
  reviewing-patches-workspace/iteration-3/benchmark.json \
  --model <model-id> --runs 3
npm run catalog
```

This writes `evals/benchmark.json` with the date, model, agent, runs, number of
cases and skill version, and checks that the delta matches the two
configurations. The README shows the delta. A skill becomes `stable` only with
a positive delta for its current major.minor (SKL-016).

## When to re-run

- Minor or major version: re-run evals and record a new benchmark.
- New model generation: re-run everything. A skill the model has outgrown shows
  a delta near zero; demote or deprecate it.
- Description change: re-run trigger evals for that skill and the library run.
