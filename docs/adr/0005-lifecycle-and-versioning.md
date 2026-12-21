# 0005. Lifecycle in metadata, semver per skill, releases by tag

- Status: accepted
- Date: 2026-12-21

## Context

Moving skills between `.experimental/` and `.curated/` folders, as some catalogs
do, changes install paths. Installers pin skills to tags and commits.

## Decision

- `metadata.status`: `experimental`, `stable` or `deprecated`.
- `metadata.version`: semver per skill. Patch for wording and gotchas, minor for
  new behaviour, major for a change of scope. Any change to a skill raises it.
- Repository releases are semver tags created with `gh skill publish --tag`.
- Commit messages follow Conventional Commits, scoped with the skill name.

## Consequences

Paths stay stable; the catalog shows status and version. Enforced by SKL-005,
SKL-007, SKL-016, SKL-017 and the commit-msg hook.
