# 0011. A skill must beat one sentence, not only the agent alone

- Status: accepted
- Date: 2026-12-22

Amends ADR-0004 (what the baseline is).

## Context

`reviewing-code-changes` had eight steps, two reference files and a script. Against
Claude alone it cut the useless findings from 21 to 6 in 18 reviews, which looked like
a reason to keep it. Against one sentence in the request, that advantage disappeared,
for about twice the tokens. A short version then tied with the sentence on six new
cases. The skill was retired after three comparisons that one could have replaced.

## Decision

- Before writing a skill, write the best sentence that anyone would add to the
  request, and run the eval cases with it (`--note`).
- If the sentence is good enough, there is no skill to write.
- Otherwise the failures of the sentence say what the skill must contain. The skill is
  compared with the sentence, on cases that neither was written from.
- The decision rule is written before the run.
- A skill that does no better than a sentence is retired: `status: deprecated`,
  `superseded-by: none`, the figures and the sentence in `evals/results.md`.

A skill that encodes knowledge the model cannot guess (internal conventions, a
private API) follows the same rule: the sentence simply fails on the first cases.

## Consequences

The first cost of a skill idea is one run per case, before any instruction is written.
`benchmark.json` still records the gain over the agent alone, which is the figure that
the catalog shows; the comparison with the sentence is in `results.md`. This is a
review question, not an automated check.
