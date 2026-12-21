# 0009. Initial category taxonomy

- Status: accepted
- Date: 2026-12-21

## Context

Anthropic sorts its internal skills into nine categories and notes that the best
skills fit one cleanly. Those nine are engineering-centred; this repository also
holds design, writing and teaching skills.

## Decision

`metadata.category` is one of: `library-api-reference`, `product-verification`,
`data-analysis`, `business-automation`, `scaffolding-templates`,
`code-quality-review`, `ci-cd-deployment`, `runbooks`,
`infrastructure-operations` (Anthropic's nine), plus `design-product`,
`writing-content`, `learning-teaching`. The list lives in
`schemas/skill-frontmatter.schema.json`; extending it takes an ADR.

## Consequences

A skill that fits no category is a sign its scope is wrong. Enforced by SKL-005.

## Sources

- https://claude.com/blog/lessons-from-building-claude-code-how-we-use-skills
