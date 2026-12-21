# 0007. Enforce rules in layers; deterministic rules block, judgements advise

- Status: accepted
- Date: 2026-12-21

## Context

An empirical study of SKILL.md files found smells in over 99% of them, and
smells, once introduced, rarely disappear; another found most reused skills are
never edited again. Rules must therefore act when a skill is written. Agents
under a failing check sometimes loosen the check instead of fixing the code.

## Decision

- One checker (`tools/check.ts`) runs at four moments: after each agent edit
  (Claude Code PostToolUse hook, feedback only), at commit (`.githooks`), in CI
  (required checks on a protected `main`) and weekly (drift).
- Rule files (`schemas/`, `tools/`, `tests/`, `template/`, `.claude/`,
  `.github/`, `.githooks/`, `docs/authoring.md`, `docs/adr/`) are protected from
  agent edits by a PreToolUse hook, lifted only by a human with
  `SKILLS_REPO_ALLOW_RULE_EDITS=1`, and owned in CODEOWNERS.
- Deterministic rules block. LLM rubric items (JUDGE) advise.
- A rule change ships with its ADR, the check, docs/authoring.md and the
  migration of every skill in one pull request.
- Every rule ID in docs/authoring.md maps to a check, and back
  (tests/traceability.test.ts).

## Consequences

The hook guard only covers file tools; shell edits are caught by CI and review.
Contributors need Node 22.18+ for the hooks.
