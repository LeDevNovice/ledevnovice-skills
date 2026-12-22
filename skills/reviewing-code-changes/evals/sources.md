# Eval sources

`build_workspaces.sh WORKSPACE_DIR` rebuilds every case; prompts in `evals.json` say `WORKSPACE`. No third-party code is stored in this repository.

| Id | Case | Source | Known issues from | Split |
|---|---|---|---|---|
| 1 | sentry-pagination | `ai-code-review-evaluation/sentry-greptile` PR 1 | Martian Code Review Bench golden comments (MIT) | train |
| 2 | grafana-webassets | `ai-code-review-evaluation/grafana-greptile` PR 8 | Martian golden comments | held out |
| 3 | calcom-sms-retry | `ai-code-review-evaluation/cal.com-greptile` PR 9 | Martian golden comments | train |
| 4 | keycloak-group-npe | `ai-code-review-evaluation/keycloak-greptile` PR 10 | Martian golden comments | held out |
| 5 | discourse-blocked-email | `ai-code-review-evaluation/discourse-greptile` PR 3 | Martian golden comments | held out |
| 6 | calcom-add-guests | `ai-code-review-evaluation/cal.com-greptile` PR 10 | Martian golden comments | held out |
| 7 | mit-numeric-range-eq | `more-itertools` 069b300 (MIT) | `len()` raises `OverflowError` above `sys.maxsize`; checked by reading | train |
| 8 | mit-sequenceview-slicing | `more-itertools` 9b2f584, reverted upstream | `str` and `range` targets break; checked by reading | held out |
| 9 | mit-zip-broadcast | `more-itertools` e426d25 | clean change (false-positive check) | train |
| 10 | mit-split-maxsplit | `more-itertools` ce676d2, message rewritten as an agent's "pure refactor" | description contradicts the diff | held out |
| 11 | sentry-github-oauth | `ai-code-review-evaluation/sentry-greptile` PR 4 | Martian golden comments, checked by reading | second set |
| 12 | grafana-device-limit | `ai-code-review-evaluation/grafana-greptile` PR 1 | Martian golden comments, checked by reading | second set |
| 13 | discourse-topic-unsubscribe | `ai-code-review-evaluation/discourse-greptile` PR 2 | Martian golden comments, checked by reading | second set |
| 14 | calcom-async-appstore | `ai-code-review-evaluation/cal.com-greptile` PR 2 | Martian golden comments, checked by reading | second set |
| 15 | mit-running-mean | `more-itertools` 1f0053e | clean change; tests run, results compared with exact fractions | second set |
| 16 | mit-chunked-even | `more-itertools` fbd5513 | clean change; tests run | second set |

Martian Code Review Bench: <https://github.com/withmartian/code-review-benchmark>, MIT licence. The forks reproduce pull requests of Sentry (FSL), Grafana (AGPL-3.0), Cal.com (AGPL-3.0), Keycloak (Apache-2.0) and Discourse (GPL-2.0); they are read at build time and never redistributed.

The more-itertools cases come from commits after mid-2026, later than the training data of the models tested in December 2026. The Martian cases are public since 2025 and may be known to the model.

Train cases are the only ones whose failures may change the skill. Held-out cases measure it. The skill's author had read every case's known issues before writing it, so held-out results are an upper bound.

## Second set

Cases 11 to 16 were chosen after the text of a short version of the skill was frozen (never released, see `results.md`), to compare it with one sentence in the request on changes that neither text was written from. The rule:

- **Changes with a known bug:** in each fork, the first unused pull request in number order, of at most 300 changed lines, with a High or Critical golden comment that reading the code confirms. Keycloak has none: the Critical comment of its only candidate, PR 2, does not hold (`getById` is not `getForLogin`, so there is no recursion).
- **Clean changes:** the two latest more-itertools commits that touch code and tests, were not reworked by a neighbouring commit, and do not concern a function used in cases 7 to 10.

## Re-running the benchmark

The cases are fetched from public git history at build time. Run these commands from the repository root, in Git Bash on Windows.

```bash
sh skills/reviewing-code-changes/evals/build_workspaces.sh ../rcc-workspaces
```

On a Claude subscription, these runs count against its 5-hour window. Here is a split into batches, each a fraction of a window. All batches must use the same options. Before each batch, check your usage page (claude.ai/settings/usage); use claude.ai and Claude Code as little as possible while a batch runs.

| Batch | Cases | Claude runs | Run it with |
|---|---|---|---|
| A | 7, 8, 9, 10 (more-itertools, small diffs) | 24 reviews | `--only 7,8,9,10` |
| B | 1, 2, 4 (Sentry, Grafana, Keycloak) | 18 reviews | `--only 1,2,4` |
| C | 3, 5, 6 (Cal.com ×2, Discourse) | 18 reviews | `--only 3,5,6` |
| D | grading of the 10 cases, then the report | 10 graders | `--stage grade`, then `--stage report` |

```bash
npm run evals -- reviewing-code-changes --workspace ../rcc-workspaces --runs 3 --allow-exec --only 7,8,9,10
```

- **A** runs first and calibrates the rest: compare your usage page before and after it. Plan B and C from what it used; if A took under a third of a window, B and C fit in one window together.
- **Exit code 3** means the runner paused. That happens on a limit, at `--stop-at` (80 % by default), or at `--max-runs`. Run the same command again after the reset; finished runs are kept.
- **`--stage status`** shows what is done for each case.
- **The weekly limit** also counts. The whole benchmark is about 70 long runs; spread the batches over several days if your week is already busy.
- **`--allow-exec`** lets reviews run the project's tests. Package installs and the network are denied. In practice only the more-itertools cases can run, and the others are reviewed by reading.
