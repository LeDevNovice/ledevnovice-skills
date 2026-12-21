# Results

Run on 2026-12-21 with claude-opus-5-5 in Claude Code subagents: 10 cases, 1 run per case for each configuration, and one blind grader per case. Each grader saw the three replies in shuffled order, checked the known issues against the code, and labelled every finding. Measured version: 0.1.0. Version 0.1.1 only tightens one output-format line and has not been re-measured.

| Measure | With skill | Without skill | reviewing-patches |
|---|---|---|---|
| Assertions passed | **98 %** | 85.5 % | 82.5 % |
| Held-out cases only (6) | **96.6 %** | 79.3 % | 82.8 % |
| Precision (true findings / all findings) | **97.6 %** | 75 % | 96.6 % |
| Known issues found (confirmed by the grader) | **22 / 22** | 19 / 22 | 16 / 22 |
| Findings judged false or trivial | **1** | 14 | 1 |
| Findings per review | 4.1 | 5.6 | 2.9 |
| Usefulness rated by the grader (1 to 5) | **4.9** | 4.1 | 4.2 |

Where the configurations differ:

- **Without the skill**, reviews find most issues but add noise: 14 trivial or false findings, and verdicts that contradict the findings ("nothing breaks" followed by two bugs to fix).
- **reviewing-patches** is as precise but misses more: the `OverflowError` regression (case 7), and it rates a broken API contract (case 4) and a false "no behavior change" claim (case 10) as non-blocking.
- **With the skill**, the one failed assertion is the verdict of case 2: the grader judged both known issues real but overstated, so the skill's "Approve with comments" there is defensible.

Limits:

- One run per configuration: differences of one case are within noise.
- Nobody could run code: the environment blocked running the repositories' code, so the "prove by test" step was never exercised.
- The skill's author had read every known issue before writing it. Held-out results are an upper bound.
- Triggering was approximated: an agent routed the 20 trigger queries among this skill and 9 neighbouring skills (20 / 20 correct). This approximation does not replace a measurement in Claude Code (`npm run triggers`).
- SkillSpector flags 4 medium items. They are known and accepted:
  - no `allowed-tools`, because proving a finding runs the project's own test command;
  - `subprocess` calls in `change_map.py`, which use argument lists without a shell;
  - one line in `proving-findings.md`, which is the rule against committing.
