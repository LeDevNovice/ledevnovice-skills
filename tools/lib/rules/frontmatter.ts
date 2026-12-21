import type { ErrorObject } from "ajv";
import { describeSchemaError, schemaErrors } from "../schemas.ts";
import { metadataOf, stringField } from "../skill.ts";
import { RESERVED_NAME_WORDS } from "../policy.ts";
import type { Finding, Skill, SkillRule } from "../types.ts";

const SKILL_MD = (skill: Skill): string => `${skill.relDir}/SKILL.md`;

function finding(rule: string, skill: Skill, message: string): Finding {
  return { rule, severity: "error", skill: skill.dirName, file: SKILL_MD(skill), message };
}

/**
 * The frontmatter schema is the single source of truth for field shapes.
 * Each schema error is routed to the rule that owns the field, so every
 * failure carries a stable, documented rule ID.
 */
function ruleOwning(error: ErrorObject): string {
  const path = error.instancePath;
  if (path === "") {
    if (error.keyword === "additionalProperties") return "SPEC-004";
    const missing = String(error.params["missingProperty"] ?? "");
    if (missing === "name") return "SPEC-002";
    if (missing === "description") return "SPEC-003";
    if (missing === "license") return "SKL-006";
    if (missing === "metadata") return "SKL-005";
    return "SPEC-001";
  }
  if (path.startsWith("/name")) return "SPEC-002";
  if (path.startsWith("/description")) return "SPEC-003";
  if (path.startsWith("/compatibility") || path.startsWith("/allowed-tools")) return "SPEC-005";
  if (path.startsWith("/license")) return "SKL-006";
  if (path.startsWith("/metadata")) return "SKL-005";
  return "SPEC-001";
}

const schemaCache = new WeakMap<Skill, ErrorObject[]>();

function frontmatterErrors(skill: Skill): ErrorObject[] {
  if (!skill.frontmatter) return [];
  let errors = schemaCache.get(skill);
  if (!errors) {
    errors = schemaErrors("skill-frontmatter", skill.frontmatter);
    schemaCache.set(skill, errors);
  }
  return errors;
}

function schemaFindings(id: string, skill: Skill): Finding[] {
  return frontmatterErrors(skill)
    .filter((error) => ruleOwning(error) === id)
    .map((error) => finding(id, skill, describeSchemaError(error)));
}

const FIRST_OR_SECOND_PERSON = /^(i|i'm|i'll|you|you're|your|we|we're|our|my|let me|let's)\b/i;
const TRIGGER_CLAUSE = /\buse (this skill )?when\b/i;

export const frontmatterRules: SkillRule[] = [
  {
    id: "SPEC-001",
    scope: "skill",
    summary: "SKILL.md exists and starts with a YAML frontmatter mapping.",
    check(skill) {
      if (skill.frontmatterError) return [finding("SPEC-001", skill, skill.frontmatterError)];
      return schemaFindings("SPEC-001", skill);
    },
  },
  {
    id: "SPEC-002",
    scope: "skill",
    summary: "name is 1-64 lowercase letters, digits and single hyphens, and equals the directory name.",
    check(skill) {
      const out = schemaFindings("SPEC-002", skill);
      const name = stringField(skill, "name");
      if (name !== undefined && name !== skill.dirName) {
        out.push(finding("SPEC-002", skill, `name "${name}" must equal the directory name "${skill.dirName}"`));
      }
      return out;
    },
  },
  {
    id: "SPEC-003",
    scope: "skill",
    summary: "description is 1-1024 characters.",
    check: (skill) => schemaFindings("SPEC-003", skill),
  },
  {
    id: "SPEC-004",
    scope: "skill",
    summary: "Frontmatter uses only portable spec fields: name, description, license, compatibility, metadata, allowed-tools.",
    check: (skill) => schemaFindings("SPEC-004", skill),
  },
  {
    id: "SPEC-005",
    scope: "skill",
    summary: "compatibility (max 500 characters) and allowed-tools (space-separated string) are well-formed when present.",
    check: (skill) => schemaFindings("SPEC-005", skill),
  },
  {
    id: "SKL-001",
    scope: "skill",
    summary: "name follows the gerund convention: its first word ends in -ing (ADR-0003).",
    check(skill) {
      const name = stringField(skill, "name");
      if (name === undefined) return [];
      const first = name.split("-")[0] ?? "";
      if (first.length >= 5 && first.endsWith("ing")) return [];
      return [finding("SKL-001", skill, `name "${name}" must start with a gerund (e.g. "reviewing-patches", "processing-pdfs")`)];
    },
  },
  {
    id: "SKL-002",
    scope: "skill",
    summary: "name contains no reserved word (anthropic, claude) and description contains no XML tags.",
    check(skill) {
      const out: Finding[] = [];
      const name = stringField(skill, "name");
      const description = stringField(skill, "description");
      for (const word of RESERVED_NAME_WORDS) {
        if (name?.split("-").includes(word)) out.push(finding("SKL-002", skill, `name must not contain the reserved word "${word}"`));
      }
      if (description !== undefined && /<[^>]*>/.test(description)) {
        out.push(finding("SKL-002", skill, "description must not contain XML tags"));
      }
      return out;
    },
  },
  {
    id: "SKL-003",
    scope: "skill",
    summary: 'description says when to use the skill with a "Use when ..." clause.',
    check(skill) {
      const description = stringField(skill, "description");
      if (description === undefined || TRIGGER_CLAUSE.test(description)) return [];
      return [finding("SKL-003", skill, 'description must state when to trigger, with a "Use when ..." clause')];
    },
  },
  {
    id: "SKL-004",
    scope: "skill",
    summary: "description is written in the third person (not I / you / we).",
    check(skill) {
      const description = stringField(skill, "description")?.trim();
      if (description === undefined || !FIRST_OR_SECOND_PERSON.test(description)) return [];
      return [finding("SKL-004", skill, 'description must be third person ("Reviews patches...", not "I review" or "You can")')];
    },
  },
  {
    id: "SKL-005",
    scope: "skill",
    summary: "metadata holds version (semver), status and category; superseded-by is the only other key allowed.",
    check: (skill) => schemaFindings("SKL-005", skill),
  },
  {
    id: "SKL-006",
    scope: "skill",
    summary: "license is set on every skill (the skill folder may be installed without the repository LICENSE).",
    check: (skill) => schemaFindings("SKL-006", skill),
  },
  {
    id: "SKL-007",
    scope: "skill",
    summary: "A deprecated skill names its replacement in metadata.superseded-by (an existing skill or none); others do not.",
    check(skill, ctx) {
      const meta = metadataOf(skill);
      if (meta.status === "deprecated") {
        const target = meta["superseded-by"];
        if (target === undefined) {
          return [finding("SKL-007", skill, 'a deprecated skill must set metadata.superseded-by (a skill name or "none")')];
        }
        if (target !== "none" && !ctx.repo.skills.some((other) => other.dirName === target)) {
          return [finding("SKL-007", skill, `metadata.superseded-by "${target}" is not a skill in this repository`)];
        }
        if (target === skill.dirName) {
          return [finding("SKL-007", skill, "a skill cannot supersede itself")];
        }
        return [];
      }
      if (meta["superseded-by"] !== undefined) {
        return [finding("SKL-007", skill, "metadata.superseded-by is only allowed when status is deprecated")];
      }
      return [];
    },
  },
];
