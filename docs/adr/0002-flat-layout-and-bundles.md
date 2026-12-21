# 0002. Flat skills/ layout, categories in metadata, bundles in the marketplace

- Status: accepted
- Date: 2026-12-21

## Context

Three needs pull on the folder tree: browsing (by category), installing (a set
of skills together) and agent routing (one skill, one job). Putting categories
in paths (`skills/engineering/x`) moves install paths every time a skill is
reclassified. Installers (`npx skills`, `gh skill`, Claude Code, Codex, Copilot
marketplaces) all find `skills/<name>/SKILL.md`, and Claude Code marketplaces can
declare several bundles over one `skills/` folder with `source: "./"` and an
explicit `skills` list, as anthropics/skills does.

## Decision

- `skills/<name>/` is flat and is the only place a skill lives.
- The category is `metadata.category`; the README catalog is generated from it.
- Bundles (what installs together) are entries of `.claude-plugin/marketplace.json`
  with `source: "./"`, `strict: false` and a `skills` list.
- No `SKILL.md` at the root or anywhere else, so installers see every skill and
  nothing else; the template file is named `SKILL.md.tmpl` for that reason.
- No symlinks: marketplaces do not follow them.
- Repository-wide skills only. A skill that serves one project lives in that
  project's `.agents/skills/` or `.claude/skills/`.

## Consequences

Install URLs never change. A skill can belong to several bundles. Enforced by
REPO-001, REPO-002, REPO-004, SKL-009, EXT-003, EXT-004.

## Sources

- https://code.claude.com/docs/en/plugin-marketplaces
- https://github.com/anthropics/skills (marketplace.json)
- https://cli.github.com/manual/gh_skill_publish
