# 0006. Reference third-party skills by pinned commit, never copy them

- Status: accepted
- Date: 2026-12-21

## Context

Skill registries carry malicious skills, and Trail of Bits bypassed every
scanner it tried, including Cisco's skill-scanner and the scanners built into
skills.sh. A copied skill loses its upstream fixes and its license trail; a
floating reference changes under us without review.

## Decision

Third-party skills are listed in `marketplace.json` as plugins whose source is
`github`, `url` or `git-subdir` with a 40-character `sha`. Updating one is a
reviewed pull request that changes the sha. Their licenses are recorded in
`THIRD_PARTY_NOTICES.md`.

## Consequences

The marketplace indexes every skill we use without vendoring any. Only upstream
repositories that are valid plugins can be referenced this way. Enforced by
REPO-003.

## Sources

- https://code.claude.com/docs/en/plugin-marketplaces
- https://blog.trailofbits.com/2026/06/03/the-sorry-state-of-skill-distribution/
