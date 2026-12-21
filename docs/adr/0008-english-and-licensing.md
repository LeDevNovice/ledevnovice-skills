# 0008. English content, Apache-2.0, license in the frontmatter

- Status: accepted
- Date: 2026-12-21

## Context

The repository is public and multi-agent. skill-validator flags extra files at a
skill root, including per-skill LICENSE files, while the specification's
`license` field travels with the skill.

## Decision

Skills, docs and tooling are written in English; a skill may produce output in
another language. The repository is Apache-2.0; each skill states its license in
`license`. No LICENSE file inside a skill folder.

## Consequences

Enforced by SKL-006 and SKL-009.
