# 0001. Keep frontmatter to the portable specification fields

- Status: accepted
- Date: 2026-12-21

## Context

The Agent Skills specification defines `name`, `description`, `license`,
`compatibility`, `metadata` and `allowed-tools`. Claude Code accepts more fields
(invocation control, forked context, hooks), but outside Claude Code only the
specification fields are accepted: other keys are a hard error when a skill is
uploaded to claude.ai or packaged. Skills from this repository are used in
claude.ai, Claude Code and other agents.

## Decision

`SKILL.md` frontmatter holds only the six specification fields. House data goes
inside `metadata` (ADR-0005, ADR-0009). A client-specific field needs a new ADR
that names the skill, the client and why the portable form cannot work.

## Consequences

Every skill installs everywhere the standard is supported. Claude Code-only
behaviours (manual-only invocation, forked context) are not available until an
ADR accepts the trade-off. Enforced by SPEC-004 and EXT-001.

## Sources

- https://agentskills.io/specification
- https://code.claude.com/docs/en/skills
