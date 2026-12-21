import { existsSync, lstatSync, readFileSync, readdirSync } from "node:fs";
import { join, normalize } from "node:path";
import {
  ALLOWED_SKILL_ENTRIES,
  MAX_BODY_LINES,
  PIPE_TO_SHELL_PATTERN,
  PLACEHOLDER_PATTERN,
  TOC_REQUIRED_ABOVE_LINES,
  TOC_SEARCH_WINDOW_LINES,
} from "../policy.ts";
import { walkFiles } from "../skill.ts";
import type { Finding, Skill, SkillRule } from "../types.ts";

function finding(rule: string, skill: Skill, message: string, file = `${skill.relDir}/SKILL.md`): Finding {
  return { rule, severity: "error", skill: skill.dirName, file, message };
}

/** Markdown links and images with a relative target: [text](target) */
const MARKDOWN_LINK = /!?\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;

function relativeLinkTargets(markdown: string): string[] {
  const withoutCode = markdown.replace(/```[\s\S]*?```/g, "").replace(/`[^`\n]*`/g, "");
  const targets: string[] = [];
  for (const match of withoutCode.matchAll(MARKDOWN_LINK)) {
    const target = match[1] ?? "";
    if (/^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith("#") || target.startsWith("/")) continue;
    targets.push(target.split("#")[0] ?? "");
  }
  return targets.filter((target) => target !== "");
}

const TEXT_EXTENSIONS = /\.(md|txt|py|sh|bash|js|mjs|cjs|ts|ps1|rb|json|ya?ml|toml)$/i;

export const contentRules: SkillRule[] = [
  {
    id: "SKL-008",
    scope: "skill",
    summary: `SKILL.md body stays under ${MAX_BODY_LINES} lines; detail moves to references/.`,
    check(skill) {
      if (skill.raw === undefined) return [];
      const lines = skill.body.split("\n").length;
      if (lines <= MAX_BODY_LINES) return [];
      return [finding("SKL-008", skill, `body has ${lines} lines; keep it under ${MAX_BODY_LINES} and move detail to references/`)];
    },
  },
  {
    id: "SKL-009",
    scope: "skill",
    summary: "The skill folder holds only SKILL.md, scripts/, references/, assets/ and evals/.",
    check(skill) {
      const out: Finding[] = [];
      for (const entry of readdirSync(skill.dir)) {
        const full = join(skill.dir, entry);
        const stat = lstatSync(full);
        if (stat.isSymbolicLink()) {
          out.push(finding("SKL-009", skill, `"${entry}" is a symlink; skills must not contain links`, `${skill.relDir}/${entry}`));
          continue;
        }
        if (!ALLOWED_SKILL_ENTRIES.has(entry)) {
          out.push(finding("SKL-009", skill, `"${entry}" is not allowed at the skill root (allowed: ${[...ALLOWED_SKILL_ENTRIES].join(", ")})`, `${skill.relDir}/${entry}`));
          continue;
        }
        if (entry === "SKILL.md" ? !stat.isFile() : !stat.isDirectory()) {
          out.push(finding("SKL-009", skill, `"${entry}" has the wrong type`, `${skill.relDir}/${entry}`));
        }
      }
      return out;
    },
  },
  {
    id: "SKL-010",
    scope: "skill",
    summary: "References stay one level deep, every relative link in SKILL.md resolves, and paths use forward slashes.",
    check(skill) {
      const out: Finding[] = [];
      const referencesDir = join(skill.dir, "references");
      if (existsSync(referencesDir)) {
        for (const entry of readdirSync(referencesDir)) {
          if (lstatSync(join(referencesDir, entry)).isDirectory()) {
            out.push(finding("SKL-010", skill, `references/${entry}/ is a subdirectory; keep reference files one level deep`, `${skill.relDir}/references/${entry}`));
          }
        }
      }
      if (skill.raw === undefined) return out;
      for (const target of relativeLinkTargets(skill.body)) {
        if (target.includes("\\")) {
          out.push(finding("SKL-010", skill, `link "${target}" uses backslashes; use forward slashes`));
          continue;
        }
        const resolved = normalize(join(skill.dir, decodeURIComponent(target)));
        if (!resolved.startsWith(normalize(skill.dir))) {
          out.push(finding("SKL-010", skill, `link "${target}" points outside the skill folder`));
        } else if (!existsSync(resolved)) {
          out.push(finding("SKL-010", skill, `link "${target}" does not resolve to a file in the skill`));
        }
      }
      return out;
    },
  },
  {
    id: "SKL-011",
    scope: "skill",
    summary: `Reference files over ${TOC_REQUIRED_ABOVE_LINES} lines open with a "Contents" section.`,
    check(skill) {
      const out: Finding[] = [];
      for (const file of walkFiles(join(skill.dir, "references"))) {
        if (!file.endsWith(".md")) continue;
        const lines = readFileSync(join(skill.dir, "references", file), "utf8").split("\n");
        if (lines.length <= TOC_REQUIRED_ABOVE_LINES) continue;
        const head = lines.slice(0, TOC_SEARCH_WINDOW_LINES);
        if (!head.some((line) => /^#{1,3}\s+(table of )?contents\b/i.test(line))) {
          out.push(finding("SKL-011", skill, `${lines.length} lines without a "## Contents" section in the first ${TOC_SEARCH_WINDOW_LINES} lines`, `${skill.relDir}/references/${file}`));
        }
      }
      return out;
    },
  },
  {
    id: "SKL-012",
    scope: "skill",
    summary: "No template placeholder (TODO, {{...}}) is left in SKILL.md, references or evals.",
    check(skill) {
      const out: Finding[] = [];
      const files = ["SKILL.md", ...walkFiles(join(skill.dir, "references")).map((f) => `references/${f}`), ...walkFiles(join(skill.dir, "evals")).filter((f) => !f.startsWith("files/")).map((f) => `evals/${f}`)];
      for (const file of files) {
        const full = join(skill.dir, file);
        if (!existsSync(full) || !TEXT_EXTENSIONS.test(file)) continue;
        const lines = readFileSync(full, "utf8").split("\n");
        lines.forEach((line, index) => {
          if (PLACEHOLDER_PATTERN.test(line)) {
            out.push(finding("SKL-012", skill, `line ${index + 1}: unresolved placeholder: ${line.trim().slice(0, 80)}`, `${skill.relDir}/${file}`));
          }
        });
      }
      return out;
    },
  },
  {
    id: "SKL-013",
    scope: "skill",
    summary: "Nothing in the skill pipes a download into a shell or interpreter (curl ... | sh).",
    check(skill) {
      const out: Finding[] = [];
      for (const file of walkFiles(skill.dir)) {
        if (file.startsWith("evals/files/") || !TEXT_EXTENSIONS.test(file)) continue;
        const lines = readFileSync(join(skill.dir, file), "utf8").split("\n");
        lines.forEach((line, index) => {
          if (PIPE_TO_SHELL_PATTERN.test(line)) {
            out.push(finding("SKL-013", skill, `line ${index + 1}: download piped into an interpreter; ship a pinned script in scripts/ instead`, `${skill.relDir}/${file}`));
          }
        });
      }
      return out;
    },
  },
];
