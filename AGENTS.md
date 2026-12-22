# Instructions for coding agents

This repository is a library of Agent Skills plus the tooling that keeps them
uniform. Read [docs/authoring.md](docs/authoring.md) before touching a skill:
every rule there has an ID, and the checks quote those IDs.

## Commands

| Command | Use |
| --- | --- |
| `npm run verify` | Typecheck, tests, house rules, catalog. Run before saying you are done. |
| `npm run check -- --skill <name>` | House rules for one skill. |
| `npm run check:external` | Third-party validators that are installed locally. |
| `npm run new -- <name> --category <c> --bundle <b>` | Create a skill. Never copy another skill's folder. |
| `npm run catalog` | Regenerate the README catalog. Never edit it by hand. |
| `npm run triggers -- skill <name>` | Trigger eval for one skill (spends tokens). |
| `npm run triggers -- library` | Trigger eval with every skill installed: finds shadowing. |
| `npm run evals -- <name> --workspace <dir>` | Output evals with and without the skill (spends tokens). |
| `npm run evals -- <name> --workspace <dir> --baseline-only --model <exact id>` | Control on a new model: does it still need the skill? |
| `npm run benchmark:record -- <name> <benchmark.json>` | Commit the measured gain of a skill. |

## How to write or change a skill

1. Evals first. Fill `evals/evals.json` with realistic prompts and run them
   without the skill, so you know what the agent gets wrong on its own.
2. Write `SKILL.md` to fix exactly those failures. Leave out what the agent
   already does well. Give a default, not a menu. Keep the body under 500 lines
   and move detail to `references/`, each file linked from `SKILL.md` with the
   condition for reading it.
3. Raise `metadata.version` for any change (SKL-017).
4. Run `npm run verify`. The edit hook reports rule failures after each edit;
   fix the skill, not the rule.

## What you must not do

- Do not edit `schemas/`, `tools/`, `tests/`, `template/`, `.claude/`,
  `.github/`, `.githooks/`, `docs/authoring.md` or `docs/adr/`. A hook blocks it.
  If a rule looks wrong, stop and explain why to the human: rule changes need
  their decision and an ADR.
- Do not add fields to the frontmatter beyond the specification (ADR-0001).
- Do not copy a third-party skill into `skills/` (ADR-0006).
- Do not commit `*-workspace/` folders.
- Do not push, tag, publish or open pull requests unless the human asks.

## Commits

Conventional Commits, scoped with the skill name:
`feat(reviewing-patches): add gotcha on binary diffs`.
