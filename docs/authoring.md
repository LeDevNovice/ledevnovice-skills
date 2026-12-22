# Authoring rules

This file is the contract every skill in this repository meets. Each rule has an
ID, and each ID is enforced by something: a check, a review rubric item or an
eval. A rule with nothing enforcing it is a wish, so `tests/traceability.test.ts`
fails when this file and the code disagree.

Changing a rule takes an ADR in [`docs/adr/`](adr/) and a pull request that
updates this file, the check and every existing skill together: the repository
never holds two conventions at once (ADR-0007).

## Contents

- [What is uniform and what is not](#what-is-uniform-and-what-is-not)
- [How rules are enforced](#how-rules-are-enforced)
- [Specification rules (SPEC)](#specification-rules-spec)
- [House rules for one skill (SKL)](#house-rules-for-one-skill-skl)
- [Repository rules (REPO)](#repository-rules-repo)
- [Third-party validators (EXT)](#third-party-validators-ext)
- [Review rubric (JUDGE)](#review-rubric-judge)
- [Lifecycle](#lifecycle)

## What is uniform and what is not

Uniform: the envelope. Frontmatter, folder layout, evals, size budgets,
lifecycle, versioning and the way a change is made.

Not uniform: the prose of the body. The specification puts no format
restriction on it, and a review skill and a migration skill need different
degrees of freedom. The body is judged by the rubric and measured by the evals,
not forced into one outline.

## How rules are enforced

| Kind | Blocks? | Where it runs |
| --- | --- | --- |
| Deterministic (SPEC, SKL, REPO) | Yes | `npm run check`: edit hook (feedback), pre-commit, CI |
| Third-party validators (EXT) | Yes in CI | `npm run check:external`: pre-commit when installed, CI always |
| Review rubric (JUDGE) | No, advisory | Pull request review, by a human or an LLM reviewer |
| Evals | Gate the `stable` status | `evals/` of each skill, recorded with `npm run benchmark:record` |

LLM judgements vary from one run to the next, so they inform and never block.
What blocks must give the same answer twice.

## Specification rules (SPEC)

Source: [Agent Skills specification](https://agentskills.io/specification).

| ID | Rule |
| --- | --- |
| SPEC-001 | `SKILL.md` exists and starts with a YAML frontmatter mapping. |
| SPEC-002 | `name` is 1-64 lowercase letters, digits and single hyphens, and equals the directory name. |
| SPEC-003 | `description` is 1-1024 characters. |
| SPEC-004 | Frontmatter uses only portable fields: `name`, `description`, `license`, `compatibility`, `metadata`, `allowed-tools` (ADR-0001). |
| SPEC-005 | `compatibility` (max 500 characters) and `allowed-tools` are well-formed when present. |

## House rules for one skill (SKL)

| ID | Rule | Why |
| --- | --- | --- |
| SKL-001 | `name` starts with a gerund (`reviewing-patches`). | One naming pattern across the collection (ADR-0003). |
| SKL-002 | `name` has no reserved word (`anthropic`, `claude`); `description` has no XML tags. | Anthropic platform constraints. |
| SKL-003 | `description` has a "Use when ..." clause. | The description is the only thing an agent sees before choosing; it must say when. |
| SKL-004 | `description` is in the third person. | It is injected into the system prompt; first or second person confuses the point of view. |
| SKL-005 | `metadata` holds `version` (semver), `status`, `category`; `superseded-by` is the only other key. | Lifecycle and catalog read these keys (ADR-0005, ADR-0009). |
| SKL-006 | `license` is set. | An installed skill travels without the repository LICENSE. |
| SKL-007 | A deprecated skill names its replacement in `metadata.superseded-by` (a skill or `none`). | Nobody is left on a dead skill without a path. |
| SKL-008 | Body under 500 lines. | Specification guidance; detail goes to `references/`. |
| SKL-009 | Skill folder holds only `SKILL.md`, `scripts/`, `references/`, `assets/`, `evals/`; no symlinks. | Installers copy the folder; anything else is noise or breaks (ADR-0002, ADR-0008). |
| SKL-010 | References one level deep, relative links resolve, forward slashes. | Agents read nested references partially; broken links waste a turn. |
| SKL-011 | Reference files over 100 lines open with a "Contents" section. | A partial read still shows the file's scope. |
| SKL-012 | No `TODO` or `{{...}}` placeholder left. | The template is a starting point, never a result. |
| SKL-013 | Nothing pipes a download into an interpreter (`curl ... \| sh`). | Skills are a supply-chain surface; ship pinned scripts instead. |
| SKL-014 | `evals/evals.json` valid, names the skill, 3+ cases, unique ids, input files exist. | Evals come before instructions (ADR-0004). |
| SKL-015 | Trigger queries valid, never shared between train and validation; `stable` needs both files, positive and negative queries, 20+ in total. | A leaked validation split measures nothing. |
| SKL-016 | `stable` needs `evals/benchmark.json` for the current major.minor, with a positive pass-rate delta. | Only a measured gain over the baseline proves the skill is worth loading. |
| SKL-017 | A changed skill raises `metadata.version` against the base branch. | Installers and users see what changed (ADR-0005). |

## Repository rules (REPO)

| ID | Rule | Why |
| --- | --- | --- |
| REPO-001 | `SKILL.md` only at `skills/<name>/SKILL.md`. | Installers scan the root and common folders; a stray file becomes a stray skill. |
| REPO-002 | `skills/` is flat: real directories, each with its own `SKILL.md`. | Install paths never move when a category changes (ADR-0002). |
| REPO-003 | `marketplace.json` follows the house schema, pins external sources to a 40-character sha, uses a non-reserved name. | Nothing third-party changes under us without review (ADR-0006). |
| REPO-004 | Every skill is in a bundle; every bundle path is a skill; bundle names unique. | A skill in no bundle cannot be installed from the marketplace. |
| REPO-005 | Descriptions total under 8,000 characters (warning). | Clients shorten or drop descriptions past their listing budget. |
| REPO-006 | No two descriptions overlap enough to shadow each other (warning). | Similar skills steal each other's triggers; the library trigger eval decides. |
| REPO-007 | The README catalog is generated, never edited by hand. | The catalog cannot drift from the skills. |

## Third-party validators (EXT)

Run by `npm run check:external`; CI installs pinned versions and requires them.

| ID | Tool | What it adds |
| --- | --- | --- |
| EXT-001 | [`skills-ref validate`](https://github.com/agentskills/agentskills/tree/main/skills-ref) | The specification's reference validator. |
| EXT-002 | [`skill-validator check --strict`](https://github.com/agent-ecosystem/skill-validator) | Token counts, orphan files, code-fence contamination, structure. Links are checked weekly. |
| EXT-003 | `claude plugin validate .` | The full Claude Code marketplace format. |
| EXT-004 | `gh skill publish --dry-run` | What GitHub's installer will see. |
| EXT-005 | [`skillspector scan --no-llm`](https://github.com/NVIDIA/SkillSpector) | Static security scan of each skill. A clean scan is a safety net, not a guarantee. |

## Review rubric (JUDGE)

Advisory. The pull request template asks the reviewer, human or LLM, to go
through these. Sources: [Anthropic skill authoring best practices](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices),
[agentskills.io best practices](https://agentskills.io/skill-creation/best-practices).

| ID | Question |
| --- | --- |
| JUDGE-001 | Does every paragraph teach something the agent would get wrong without it? Cut the rest. |
| JUDGE-002 | Is there one default per decision, with an escape hatch, rather than a menu of options? |
| JUDGE-003 | Is the degree of freedom right: exact steps where a mistake is costly, goals and constraints where many paths work? |
| JUDGE-004 | Do the gotchas come from observed failures, not from imagined ones? |
| JUDGE-005 | Is each script there because the agent would otherwise rewrite it or get it wrong, and does it handle its own errors? |
| JUDGE-006 | Is the description specific enough that a near-miss request would not trigger it, and broad enough to catch indirect phrasings? |
| JUDGE-007 | Is the scope one coherent unit of work, neither a fragment that needs three other skills nor a catch-all? |
| JUDGE-008 | Is anything time-sensitive or tied to one model version stated in a way that will go stale? |

## Lifecycle

| Status | Enters when | Leaves when |
| --- | --- | --- |
| `experimental` | Created with `npm run new`. Needs SPEC, SKL and REPO rules green, including 3+ evals. | It meets the `stable` bar, or one sentence does as well (ADR-0011): `deprecated`. |
| `stable` | Train and validation trigger queries (20+), and a benchmark with a positive delta for the current major.minor (SKL-015, SKL-016). | The control on a newly adopted model says `outgrown` (ADR-0010), or one sentence in the request does as well (ADR-0011): `deprecated`. |
| `deprecated` | `metadata.superseded-by` names its replacement or `none` (SKL-007). | Removed in a later major release of the repository. |

Versions follow semver per skill: patch for wording and gotchas, minor for new
behaviour (a new benchmark is due), major for a change of scope or interface.
