# Results

**In short:** on claude-opus-5-5, this skill does not find clearly more problems than Claude alone. It makes reviews less noisy, for about 2.6 times the tokens.

Run on 2026-12-21 and 2026-12-22 with claude-opus-5-5 in Claude Code: 10 cases, one blind grader per case. Cases 7 to 10 ran three times per configuration, cases 1 to 6 once; every case weighs the same. Measured version: 0.1.2. Version 0.1.3 only updates this folder and the version number.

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

Decision rule, written before the last three cases were run again: keep the skill if it finds as many known issues as Claude alone, within one, with clearly less noise. It does, so it stays, as a noise reducer. It stays `experimental`.

## What went wrong on the way

- **The first benchmark flattered the skill.** Version 0.1.0, run once per case in subagents that could not run code, scored 98 % against 85.5 % and found 22 known issues out of 22. That gain (+12.5 points) did not hold in the real Claude Code.
- **Three reviews were lost, then run again.** In cases 3, 4 and 5 with the skill, a background search ended after the review, and the runner kept only the follow-up message. The first total was 78.0 % against 82.7 %, against the skill. After the fix, both configurations of these cases were run again, not only the side that failed.

## Limits

- Ten cases, six of them run once: differences of one case are noise.
- Batches did not all run under the same conditions: the Claude Code version may differ, and background commands were off only for cases 3 to 5.
- The skill's author had read every known issue before writing it, so these results are an upper bound.
- Nothing separates the effect of the instructions from the effect of the extra tokens. A one-line prompt such as "check each finding before writing it" was not tested.
- Nothing is claimed about other models (ADR-0010).
- SkillSpector flags 4 medium items. They are known and accepted:
  - no `allowed-tools`, because proving a finding runs the project's own test command;
  - `subprocess` calls in `change_map.py`, which use argument lists without a shell;
  - one line in `proving-findings.md`, which is the rule against committing.
