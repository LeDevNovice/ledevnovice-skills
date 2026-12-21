import { existsSync, readFileSync, readdirSync, lstatSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { parse as parseYaml } from "yaml";
import type { Frontmatter, Repo, Skill, SkillMetadata } from "./types.ts";

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;

export function toPosix(path: string): string {
  return path.split(sep).join("/");
}

export function parseSkillMd(raw: string): {
  frontmatter: Frontmatter | undefined;
  error: string | undefined;
  body: string;
} {
  const match = FRONTMATTER.exec(raw);
  if (!match) {
    return { frontmatter: undefined, error: "SKILL.md must start with a YAML frontmatter block delimited by ---", body: raw };
  }
  const body = raw.slice(match[0].length);
  try {
    const value: unknown = parseYaml(match[1] ?? "", { uniqueKeys: true, prettyErrors: true });
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
      return { frontmatter: undefined, error: "frontmatter must be a YAML mapping", body };
    }
    return { frontmatter: value as Frontmatter, error: undefined, body };
  } catch (err) {
    return { frontmatter: undefined, error: `frontmatter is not valid YAML: ${(err as Error).message}`, body };
  }
}

export function loadSkill(root: string, dir: string): Skill {
  const skillMd = join(dir, "SKILL.md");
  const dirName = dir.split(sep).pop() ?? dir;
  const relDir = toPosix(relative(root, dir));
  if (!existsSync(skillMd)) {
    return { dirName, dir, relDir, raw: undefined, frontmatter: undefined, frontmatterError: "missing SKILL.md", body: "" };
  }
  const raw = readFileSync(skillMd, "utf8");
  const parsed = parseSkillMd(raw);
  return { dirName, dir, relDir, raw, frontmatter: parsed.frontmatter, frontmatterError: parsed.error, body: parsed.body };
}

/** Directories directly under skills/ (symlinks and files are reported by REPO rules, not loaded). */
export function listSkillDirs(root: string): string[] {
  const skillsDir = join(root, "skills");
  if (!existsSync(skillsDir)) return [];
  return readdirSync(skillsDir)
    .filter((entry) => !entry.startsWith("."))
    .map((entry) => join(skillsDir, entry))
    .filter((path) => {
      const stat = lstatSync(path);
      return stat.isDirectory() && !stat.isSymbolicLink();
    })
    .sort();
}

export function loadRepo(root: string): Repo {
  return { root, skills: listSkillDirs(root).map((dir) => loadSkill(root, dir)) };
}

/** The string-valued metadata entries; anything else is reported by SKL-005 and ignored here. */
export function metadataOf(skill: Skill): SkillMetadata {
  const meta = skill.frontmatter?.metadata;
  if (!meta || typeof meta !== "object" || Array.isArray(meta)) return {};
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(meta)) if (typeof value === "string") out[key] = value;
  return out as SkillMetadata;
}

export function stringField(skill: Skill, key: string): string | undefined {
  const value = skill.frontmatter?.[key];
  return typeof value === "string" ? value : undefined;
}

/** All files under a directory, recursively, as paths relative to that directory (forward slashes). */
export function walkFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  const visit = (current: string): void => {
    for (const entry of readdirSync(current)) {
      const full = join(current, entry);
      const stat = lstatSync(full);
      if (stat.isDirectory()) visit(full);
      else out.push(toPosix(relative(dir, full)));
    }
  };
  visit(dir);
  return out.sort();
}

export function readJson(path: string): { value: unknown; error: string | undefined } {
  try {
    return { value: JSON.parse(readFileSync(path, "utf8")), error: undefined };
  } catch (err) {
    return { value: undefined, error: (err as Error).message };
  }
}
