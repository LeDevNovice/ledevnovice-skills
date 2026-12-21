# GitHub setup

Steps the files cannot do on their own.

## First commit

```bash
git init -b main
npm ci                      # after git init: also points git at .githooks/
git add .
git update-index --chmod=+x .githooks/pre-commit .githooks/commit-msg   # needed on Windows
git commit -m "feat: ..."
gh repo create LeDevNovice/ledevnovice-skills --public --source . --push
```

On Windows, files have no exec bit, so git records the hooks as plain files
unless told otherwise; Linux and macOS clones would then skip them. CI fails on
that case.

The steps below run once after the first push.

## Protect main

The ruleset requires a pull request and the four CI checks (`check`, `spec`,
`marketplace`, `security`), and forbids force pushes and deletion, with no
bypass.

```bash
gh api repos/LeDevNovice/ledevnovice-skills/rulesets \
  --method POST --input .github/rulesets/protect-main.json
```

Or in the web UI: Settings → Rules → Rulesets → New ruleset → Import a ruleset.

Run CI once on `main` before creating the ruleset, so the check names exist.

## Security features

- Settings → Code security: enable private vulnerability reporting, Dependabot
  alerts and secret scanning push protection.

## Repository details

- Description: "Evaluated, portable Agent Skills. Every skill ships its evals and its measured gain."
- Topics: `agent-skills`, `claude-code`, `skills`, `llm-evaluation`.
