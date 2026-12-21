# Security

Skills give instructions and scripts to agents that can run commands, so this
repository treats them as code.

## What every skill must respect

- No download piped into an interpreter (SKL-013). Scripts ship in `scripts/`,
  with their dependencies pinned.
- `allowed-tools`, when set, lists the fewest tools the skill needs.
- No secrets, tokens or personal data in a skill or its eval files.
- Third-party skills are referenced by commit sha, never copied (ADR-0006).

## What the pipeline checks

- `gitleaks` on the whole history, on every pull request.
- `skillspector scan --no-llm` on each skill (EXT-005).
- Human review of every change to `scripts/`.

Scanners miss things: Trail of Bits bypassed every skill scanner it tested in
2026. Review is the control; scanners are a safety net.

## Reporting a vulnerability

Use GitHub's private vulnerability reporting on this repository
(Security → Report a vulnerability). Please do not open a public issue.
