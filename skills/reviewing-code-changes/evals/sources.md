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

Martian Code Review Bench: <https://github.com/withmartian/code-review-benchmark>, MIT licence. The forks reproduce pull requests of Sentry (FSL), Grafana (AGPL-3.0), Cal.com (AGPL-3.0), Keycloak (Apache-2.0) and Discourse (GPL-2.0); they are read at build time and never redistributed.

The more-itertools cases come from commits after mid-2026, later than the training data of the models tested in December 2026. The Martian cases are public since 2025 and may be known to the model.

Train cases are the only ones whose failures may change the skill. Held-out cases measure it. The skill's author had read every case's known issues before writing it, so held-out results are an upper bound.
