import { contentRules } from "./content.ts";
import { evalRules } from "./evals.ts";
import { frontmatterRules } from "./frontmatter.ts";
import { repoRules } from "./repo.ts";
import { versioningRules } from "./versioning.ts";
import type { Finding, Repo, Rule, RuleContext, SkillRule } from "../types.ts";

/** Every rule, in documentation order. docs/authoring.md must list exactly these IDs (tests/traceability.test.ts). */
export const ALL_RULES: readonly Rule[] = [...frontmatterRules, ...contentRules, ...evalRules, ...versioningRules, ...repoRules];

const SKILL_RULES = ALL_RULES.filter((rule): rule is SkillRule => rule.scope === "skill");

/** Rules that only make sense with a readable frontmatter; skipped when SPEC-001 fails, to avoid noise. */
const NEEDS_FRONTMATTER = new Set([
  "SPEC-002", "SPEC-003", "SPEC-004", "SPEC-005",
  "SKL-001", "SKL-002", "SKL-003", "SKL-004", "SKL-005", "SKL-006", "SKL-007", "SKL-008",
  "SKL-015", "SKL-016", "SKL-017",
]);

export interface RunOptions {
  base?: string | undefined;
  /** Restrict skill rules to this skill and skip repository rules. */
  onlySkill?: string | undefined;
}

export function runRules(repo: Repo, options: RunOptions = {}): Finding[] {
  const ctx: RuleContext = { repo, base: options.base };
  const findings: Finding[] = [];
  const skills = options.onlySkill ? repo.skills.filter((s) => s.dirName === options.onlySkill) : repo.skills;
  for (const skill of skills) {
    const broken = skill.frontmatter === undefined;
    for (const rule of SKILL_RULES) {
      if (broken && NEEDS_FRONTMATTER.has(rule.id)) continue;
      findings.push(...rule.check(skill, ctx));
    }
  }
  if (!options.onlySkill) {
    for (const rule of ALL_RULES) if (rule.scope === "repo") findings.push(...rule.check(ctx));
  }
  return findings;
}
