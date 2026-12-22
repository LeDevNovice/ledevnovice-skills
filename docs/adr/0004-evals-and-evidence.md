# 0004. Every skill ships its evals; stable skills ship their measured gain

- Status: accepted, amended by 0010 and 0011
- Date: 2026-12-21

## Context

Public skills mostly do not help: in SWE-Skills-Bench, 39 of 49 public skills
gave no pass-rate gain. Curated skills help on average in SkillsBench, but some
tasks get worse, and self-generated skills give no benefit. Structure scores
from linters or LLM judges do not show behaviour. The only evidence of value is
a run with the skill compared with a run without it.

`evals/evals.json` is read by the agentskills.io eval guide, Anthropic's
skill-creator and NVIDIA SkillEvaluator, so it keeps us compatible with all of
them. Trigger evals use a train/validation split to avoid overfitting the
description.

## Decision

- `evals/evals.json`: 3+ realistic cases, written before `SKILL.md`.
- `evals/train_queries.json` and `evals/validation_queries.json`: required for
  `stable`, 20+ queries, both labels, no query in both files.
- `evals/benchmark.json`: committed summary of the latest with/without run, with
  date, model, agent, runs and skill version, produced by
  `npm run benchmark:record`. Raw workspaces (`*-workspace/`) are not committed.
- `stable` requires a positive pass-rate delta for the current major.minor.
- The README shows the measured gain of every skill.

## Consequences

A skill costs real eval time before it is called stable; a skill that does not
beat the agent alone stays experimental or goes. Enforced by SKL-014, SKL-015,
SKL-016, REPO-007.

## Sources

- https://agentskills.io/skill-creation/evaluating-skills
- https://agentskills.io/skill-creation/optimizing-descriptions
- https://arxiv.org/abs/2603.15401 (SWE-Skills-Bench)
- https://arxiv.org/abs/2602.12670 (SkillsBench)
