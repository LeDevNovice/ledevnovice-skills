# Results

**In short:** the skill was retired. On claude-opus-5-5, one sentence added to the request does as well for about half the tokens:

> Check every finding in the code before reporting it. Report everything that blocks the merge, then at most three non-blocking remarks. Leave out style, naming, changelog and optional suggestions.

Three comparisons led there, on 2026-12-21 and 2026-12-22. The decision rules of the second and third were written before the runs, that of the first before its last three cases.

## 1. The skill against Claude alone (cases 1 to 10)

The skill makes reviews less noisy, for about 2.6 times the tokens. It does not find clearly more problems. Details [below](#the-first-comparison-in-detail).

## 2. The skill against one sentence (cases 1 to 10)

One review per case with the sentence, graded blind next to the first review with the skill of each case.

| Measure | With skill 0.1.2 | One sentence |
|---|---|---|
| False or trivial findings | 3 | 2 |
| Known issues found | 85 % | 80 % |
| Right verdicts | 8 / 10 | 6 / 10 |
| Usefulness (1 to 5) | 4.6 | 4.2 |
| Tokens per review | 264k | **142k** |

Rule: the sentence wins with at most 6 false or trivial findings and as many known issues as the skill, within one. It did, at the limit. The sentence was written after reading the useless findings of these same cases, so a second set was needed. What the skill still had was the verdict: in cases 3 and 5, the sentence found a serious bug and approved anyway.

## 3. A short version against the sentence (cases 11 to 16, new)

The short version kept the sentence and defined the verdict in one paragraph:

> Check every finding in the code before reporting it.
>
> Start with a verdict. **Changes requested** if realistic input gives a wrong result, a crash, data loss, a security hole or a broken contract, or if you would ask for any fix before merging. Otherwise **Approve**. Never approve and ask for a fix first.
>
> Report everything that blocks. Add a non-blocking remark only if the author would thank you for it, three at most. Leave out style, naming, changelog and optional suggestions.

| Measure | Short version | One sentence |
|---|---|---|
| Right verdicts | 6 / 6 | 6 / 6 |
| Known issues found, in the 4 changes with a bug | 5 / 6 | 6 / 6 |
| False or trivial findings | 1 | 4 |
| Usefulness (1 to 5) | 4.7 | 4.5 |
| Tokens per review | 242k | **169k** |

Rule: the short version becomes 0.2.0 if it gives at least two more right verdicts without blocking a clean change; otherwise the skill is retired. It gave none more, so it was never released.

## What this does not show

- Six cases only reveal a large gap. A tie does not prove that the two are equal.
- The verdict problem seen in cases 3 and 5 did not come back on the new cases, but the sentence still gave 12 right verdicts out of 16 overall. Ask for an explicit verdict when it matters.
- Nothing is claimed about other models (ADR-0010).

## The first comparison in detail

Run on 2026-12-21 and 2026-12-22 with claude-opus-5-5 in Claude Code: 10 cases, one blind grader per case. Cases 7 to 10 ran three times per configuration, cases 1 to 6 once; every case weighs the same. Measured version: 0.1.2.

| Measure | With skill | Without skill |
|---|---|---|
| Known issues found | 85.0 % | 81.7 % |
| Precision (true findings / all findings) | **89.8 %** | 80.3 % |
| False or trivial findings (18 reviews each) | **6** | 21 |
| Of which presented as blocking | 0 | 0 |
| Assertions passed | 90.0 % | 88.7 % |
| Usefulness rated by the grader (1 to 5) | 4.6 | 4.4 |
| Findings per review | 3.9 | 5.9 |
| Tokens per review | 262k | **102k** |

How to read it:

- The real difference is noise: 6 false or trivial findings against 21. None of them was presented as blocking, on either side.
- The gaps in assertions (1.3 points), known issues and usefulness are too small to mean anything with 10 cases.
- The skill missed a real problem that Claude alone found (case 2), and found a regression that Claude alone missed in two runs out of three (case 7).

Decision rule, written before the last three cases were run again: keep the skill if it finds as many known issues as Claude alone, within one, with clearly less noise. It did, so it stayed until the second comparison.

### What went wrong on the way

- **The first benchmark flattered the skill.** Version 0.1.0, run once per case in subagents that could not run code, scored 98 % against 85.5 % and found 22 known issues out of 22. That gain (+12.5 points) did not hold in the real Claude Code.
- **Three reviews were lost, then run again.** In cases 3, 4 and 5 with the skill, a background search ended after the review, and the runner kept only the follow-up message. The first total was 78.0 % against 82.7 %, against the skill. After the fix, both configurations of these cases were run again, not only the side that failed.

### Limits

- Ten cases, six of them run once: differences of one case are noise.
- Batches did not all run under the same conditions: the Claude Code version may differ, and background commands were off only for cases 3 to 5.
- The skill's author had read every known issue before writing it, so these results are an upper bound.
- Nothing separates the effect of the instructions from the effect of the extra tokens. The second comparison tests that.
- Nothing is claimed about other models (ADR-0010).
- SkillSpector flags 4 medium items. They are known and accepted:
  - no `allowed-tools`, because proving a finding runs the project's own test command;
  - `subprocess` calls in `change_map.py`, which use argument lists without a shell;
  - one line in `proving-findings.md`, which is the rule against committing.
