# 0010. A benchmark is a dated measurement, not a permanent guarantee

- Status: accepted
- Date: 2026-12-22

Amends ADR-0004 (what to re-run, and when).

## Context

The first protocol asked for three runs per case, with and without the skill, and
for all of it again on every new model generation. For one skill of ten cases that
is 60 reviews and 10 gradings per model: one person cannot keep that up, and the
result still expires.

- Verdicts do not transfer: in a study of four models, 37 % of skills got
  contradictory verdicts somewhere among them.
- At equal budget, more cases beat more runs: three tasks run once misclassify
  11.4 % of the library, one task run three times 16.1 %.
- Detecting drift within one model is a project of its own: livenerf runs about 90
  samples a day to see a change of about 7 points over ten days.
- Skills age for two reasons. Those that fill a gap in the model lose their use when
  the model improves. Those that encode a way of working do not.

## Decision

- A recorded benchmark names its model, Claude Code version, effort and date. The
  catalog shows the gain with its model and date. We claim nothing about other
  models, and we do not test models we do not use.
- `--runs` defaults to 1. To know more, add cases before runs. Every case weighs the
  same in the report, whatever its number of runs.
- One iteration measures one exact model id. An alias is resolved on the first run,
  and the runner refuses to mix models.
- On adopting a new model, run only the control: `npm run evals -- <skill>
  --baseline-only --model <exact id>`, the same cases without the skill.
  - `outgrown`: the model alone reaches the pass rate **and** the precision recorded
    with the skill, within 5 points. Retire the skill and keep the figures.
  - `gap`: the model alone is close to the recorded baseline. Keep the skill.
  - `unclear`: measure both sides on that model.
- The verdict is advice. The 5-point margin is a house heuristic, not a statistical
  bound.
- A skill that encodes a way of working is judged on whether its steps are followed.
  Its assertions check that, on the minimum number of cases.
- A failure seen in real use becomes a new eval case.
- Rules whose violation is unacceptable go in a hook, a permission or CI, not only
  in a skill.

## Consequences

A model change costs one run per case instead of six. We accept that a skill may
have changed value on a model we did not test, and that small drifts go unseen.
`gap` does not prove that the skill still helps on the new model, only that there is
still something to fix. The benchmark also does not separate the instructions from
the extra tokens they make the agent spend. Enforced by the runner,
`benchmark:record` and SKL-016.

## Sources

- https://arxiv.org/abs/2610.32322 (skill retirement, runs against tasks)
- https://arxiv.org/abs/2610.08875 (the same skills across models and harnesses)
- https://github.com/ninjahawk/livenerf/wiki
- https://claude.com/blog/improving-skill-creator-test-measure-and-refine-agent-skills
