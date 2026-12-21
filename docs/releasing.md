# Releasing

- Each skill carries its own semver in `metadata.version` (ADR-0005).
- The repository is released as a whole with semver tags, so installers can pin
  a skill to a tag (`gh skill install LeDevNovice/ledevnovice-skills <skill>@v1.2.0`).

## Steps

1. `main` is green (all required checks).
2. Dry run: `gh skill publish --dry-run` (requires gh 2.90+).
3. Publish: `gh skill publish --tag vX.Y.Z`. Bump the major when a skill is
   removed or renamed, the minor when one is added or gains behaviour, the
   patch otherwise.
4. The Claude Code marketplace reads `main`; nothing else to publish there.

Only the repository owner tags and publishes.
