# Third-party notices

Third-party skills referenced by `.claude-plugin/marketplace.json` are pinned to
a commit and keep their own licenses. None are referenced yet.

| Plugin | Upstream | Commit | License |
| --- | --- | --- | --- |

## Eval data

No third-party code is stored in this repository. Some eval assertions restate
known issues published by other projects; the code under review is fetched at
build time by each skill's `evals/build_workspaces.sh`.

| Skill | Source | Used for | License |
| --- | --- | --- | --- |
| reviewing-code-changes | [withmartian/code-review-benchmark](https://github.com/withmartian/code-review-benchmark) | Known issues of eval cases 1 to 6, restated as assertions | MIT |
| reviewing-code-changes | [more-itertools/more-itertools](https://github.com/more-itertools/more-itertools) | Commits reviewed in eval cases 7 to 10 (fetched, not stored) | MIT |
