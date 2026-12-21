import { existsSync, lstatSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { readmeIsCurrent } from "../catalog.ts";
import {
  DESCRIPTION_SIMILARITY_WARN,
  IGNORED_SKILLS_DIR_ENTRIES,
  LIBRARY_DESCRIPTION_BUDGET_CHARS,
  RESERVED_MARKETPLACE_NAMES,
} from "../policy.ts";
import { validateAgainst } from "../schemas.ts";
import { readJson, stringField, toPosix } from "../skill.ts";
import type { Finding, RepoRule } from "../types.ts";

const MARKETPLACE = ".claude-plugin/marketplace.json";
const SKIP_DIRS = new Set([".git", "node_modules"]);

interface Bundle {
  name: string;
  source: string | { source: string; sha: string };
  skills?: string[];
}

function error(rule: string, message: string, file?: string): Finding {
  return file === undefined ? { rule, severity: "error", message } : { rule, severity: "error", message, file };
}

function findSkillMdFiles(root: string): string[] {
  const out: string[] = [];
  const visit = (dir: string): void => {
    for (const entry of readdirSync(dir)) {
      if (SKIP_DIRS.has(entry) || entry.endsWith("-workspace")) continue;
      const full = join(dir, entry);
      const stat = lstatSync(full);
      if (stat.isDirectory() && !stat.isSymbolicLink()) visit(full);
      else if (entry === "SKILL.md") out.push(toPosix(relative(root, full)));
    }
  };
  visit(root);
  return out;
}

export function loadMarketplace(root: string): { bundles: Bundle[] | undefined; findings: Finding[] } {
  const path = join(root, MARKETPLACE);
  if (!existsSync(path)) return { bundles: undefined, findings: [error("REPO-003", "missing", MARKETPLACE)] };
  const { value, error: parseError } = readJson(path);
  if (parseError) return { bundles: undefined, findings: [error("REPO-003", `not valid JSON: ${parseError}`, MARKETPLACE)] };
  const findings = validateAgainst("marketplace", value).map((e) => error("REPO-003", e, MARKETPLACE));
  const doc = value as { name?: unknown; plugins?: Bundle[] };
  if (typeof doc.name === "string" && (RESERVED_MARKETPLACE_NAMES.has(doc.name) || /claude|anthropic/i.test(doc.name))) {
    findings.push(error("REPO-003", `marketplace name "${doc.name}" is reserved or reads as an official Anthropic marketplace`, MARKETPLACE));
  }
  return { bundles: findings.length === 0 ? (doc.plugins ?? []) : undefined, findings };
}

function words(text: string): Set<string> {
  return new Set(text.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []);
}

export function jaccard(a: string, b: string): number {
  const x = words(a);
  const y = words(b);
  if (x.size === 0 || y.size === 0) return 0;
  let shared = 0;
  for (const word of x) if (y.has(word)) shared += 1;
  return shared / (x.size + y.size - shared);
}

export const repoRules: RepoRule[] = [
  {
    id: "REPO-001",
    scope: "repo",
    summary: "SKILL.md files exist only at skills/<name>/SKILL.md (none at the root, none in template/ or elsewhere).",
    check(ctx) {
      return findSkillMdFiles(ctx.repo.root)
        .filter((file) => !/^skills\/[^/]+\/SKILL\.md$/.test(file))
        .map((file) => error("REPO-001", "SKILL.md outside skills/<name>/ would be picked up by installers as a stray skill", file));
    },
  },
  {
    id: "REPO-002",
    scope: "repo",
    summary: "skills/ is flat: every entry is a real directory holding its own SKILL.md (no categories, files or symlinks).",
    check(ctx) {
      const skillsDir = join(ctx.repo.root, "skills");
      if (!existsSync(skillsDir)) return [error("REPO-002", "skills/ directory is missing", "skills")];
      const out: Finding[] = [];
      for (const entry of readdirSync(skillsDir)) {
        if (IGNORED_SKILLS_DIR_ENTRIES.has(entry)) continue;
        const full = join(skillsDir, entry);
        const stat = lstatSync(full);
        const file = `skills/${entry}`;
        if (stat.isSymbolicLink()) out.push(error("REPO-002", "symlinks are not allowed in skills/ (installers and marketplaces skip them)", file));
        else if (!stat.isDirectory()) out.push(error("REPO-002", "only skill directories are allowed in skills/", file));
        else if (entry.startsWith(".")) out.push(error("REPO-002", "hidden directories are not allowed in skills/", file));
        else if (!existsSync(join(full, "SKILL.md"))) out.push(error("REPO-002", "directory without SKILL.md: skills/ must stay flat (categories live in metadata.category)", file));
      }
      return out;
    },
  },
  {
    id: "REPO-003",
    scope: "repo",
    summary: ".claude-plugin/marketplace.json matches the house schema, pins external sources to a commit sha, and uses a non-reserved name.",
    check: (ctx) => loadMarketplace(ctx.repo.root).findings,
  },
  {
    id: "REPO-004",
    scope: "repo",
    summary: "Every skill belongs to at least one bundle, every bundle path is a skill, and bundle names are unique.",
    check(ctx) {
      const { bundles } = loadMarketplace(ctx.repo.root);
      if (!bundles) return [];
      const out: Finding[] = [];
      const listed = new Set<string>();
      const names = new Set<string>();
      for (const bundle of bundles) {
        if (names.has(bundle.name)) out.push(error("REPO-004", `duplicate bundle name "${bundle.name}"`, MARKETPLACE));
        names.add(bundle.name);
        if (bundle.source !== "./") continue;
        if (!bundle.skills || bundle.skills.length === 0) {
          out.push(error("REPO-004", `local bundle "${bundle.name}" lists no skills`, MARKETPLACE));
          continue;
        }
        for (const path of bundle.skills) {
          const name = path.replace("./skills/", "");
          listed.add(name);
          if (!ctx.repo.skills.some((skill) => skill.dirName === name)) {
            out.push(error("REPO-004", `bundle "${bundle.name}" lists ${path}, which is not a skill`, MARKETPLACE));
          }
        }
      }
      for (const skill of ctx.repo.skills) {
        if (!listed.has(skill.dirName)) {
          out.push({ rule: "REPO-004", severity: "error", skill: skill.dirName, file: MARKETPLACE, message: `skill "${skill.dirName}" is in no bundle, so no installer can reach it` });
        }
      }
      return out;
    },
  },
  {
    id: "REPO-005",
    scope: "repo",
    summary: `All descriptions together stay under ${LIBRARY_DESCRIPTION_BUDGET_CHARS} characters, the smallest listing budget we know of (warning).`,
    check(ctx) {
      const total = ctx.repo.skills.reduce((sum, skill) => sum + (stringField(skill, "description")?.length ?? 0), 0);
      if (total <= LIBRARY_DESCRIPTION_BUDGET_CHARS) return [];
      return [{ rule: "REPO-005", severity: "warning", message: `descriptions total ${total} characters; clients may shorten or drop some above ${LIBRARY_DESCRIPTION_BUDGET_CHARS}` }];
    },
  },
  {
    id: "REPO-006",
    scope: "repo",
    summary: "No two descriptions overlap enough to shadow each other (lexical pre-check, warning; the library trigger eval decides).",
    check(ctx) {
      const out: Finding[] = [];
      const skills = ctx.repo.skills;
      for (let i = 0; i < skills.length; i += 1) {
        for (let j = i + 1; j < skills.length; j += 1) {
          const a = skills[i]!;
          const b = skills[j]!;
          const score = jaccard(stringField(a, "description") ?? "", stringField(b, "description") ?? "");
          if (score >= DESCRIPTION_SIMILARITY_WARN) {
            out.push({ rule: "REPO-006", severity: "warning", skill: a.dirName, message: `description overlaps "${b.dirName}" (${score.toFixed(2)}); run npm run triggers -- library to check for shadowing` });
          }
        }
      }
      return out;
    },
  },
  {
    id: "REPO-007",
    scope: "repo",
    summary: "The README catalog is regenerated from the skills (npm run catalog).",
    check(ctx) {
      const status = readmeIsCurrent(ctx.repo.root, ctx.repo);
      return status.ok ? [] : [error("REPO-007", status.reason ?? "catalog out of date", "README.md")];
    },
  },
];
