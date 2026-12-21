# Contributing

## Setup

- Node.js 22.18 or later, then `npm install` (enables `.githooks/`).
- Optional locally, required in CI (versions pinned in `.github/workflows/ci.yml`):

| Tool | Install |
| --- | --- |
| `skills-ref` | `pip install "git+https://github.com/agentskills/agentskills@<sha>#subdirectory=skills-ref"` (pinned to an upstream commit: the PyPI package of the same name did not match the upstream source when this repository was set up) |
| `skill-validator` | `go install github.com/agent-ecosystem/skill-validator/cmd/skill-validator@v1.8.0` |
| `claude` | `npm install -g @anthropic-ai/claude-code` |
| `gh` 2.90+ | https://cli.github.com |
| `skillspector` | `uv pip install "git+https://github.com/NVIDIA/SkillSpector@<sha>"` |

## A change, step by step

1. Branch from `main`.
2. New skill: `npm run new -- <gerund-name> --category <category> --bundle <bundle>`.
   Existing skill: raise `metadata.version` (SKL-017).
3. Evals first, then `SKILL.md` ([docs/evaluating.md](docs/evaluating.md)).
4. `npm run verify` and `npm run check:external`.
5. Commit with Conventional Commits scoped with the skill name.
6. Open a pull request; the template walks through the review rubric (JUDGE).

## Changing a rule

Rules live in `schemas/`, `tools/`, `docs/authoring.md`. A change needs:

1. An ADR in `docs/adr/` (copy `0000-template.md`).
2. The check, the test and `docs/authoring.md` updated together
   (`tests/traceability.test.ts` fails otherwise).
3. Every existing skill migrated in the same pull request.

Claude Code blocks agent edits to these files; a human lifts the guard for one
session with `SKILLS_REPO_ALLOW_RULE_EDITS=1 claude`.

## Third-party skills

Never copy them into `skills/`. Add a plugin entry to
`.claude-plugin/marketplace.json` with a `github`, `url` or `git-subdir` source
and a 40-character `sha`, and record the license in `THIRD_PARTY_NOTICES.md`
(ADR-0006).
