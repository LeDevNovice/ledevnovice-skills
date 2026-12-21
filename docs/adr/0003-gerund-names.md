# 0003. Name skills with a gerund

- Status: accepted
- Date: 2026-12-21

## Context

Anthropic's authoring guide recommends gerund names (`processing-pdfs`,
`reviewing-patches`) because they name the activity, and warns against mixing
naming patterns inside one collection. The specification only constrains the
characters.

## Decision

A skill name starts with a gerund: its first hyphen-separated word ends in
`-ing` and is at least five letters long (so `using-` passes and `ring-` does not). Names never contain `anthropic` or
`claude`.

## Consequences

Some existing personal skills (`deep-design`, `write-article`) get new names
when they join (`designing-deep-modules`, `writing-articles`). Enforced by
SKL-001, SKL-002 and by `npm run new`.

## Sources

- https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices
