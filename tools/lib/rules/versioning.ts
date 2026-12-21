import { execFileSync } from "node:child_process";
import { metadataOf, parseSkillMd } from "../skill.ts";
import type { Finding, SkillMetadata, SkillRule } from "../types.ts";

function git(root: string, args: string[]): string | undefined {
  try {
    return execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return undefined;
  }
}

function parseVersion(version: string | undefined): [number, number, number] | undefined {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version ?? "");
  if (!match) return undefined;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

export function isGreater(next: string | undefined, previous: string | undefined): boolean {
  const a = parseVersion(next);
  const b = parseVersion(previous);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i += 1) {
    if (a[i]! !== b[i]!) return a[i]! > b[i]!;
  }
  return false;
}

export const versioningRules: SkillRule[] = [
  {
    id: "SKL-017",
    scope: "skill",
    summary: "Any change to a skill raises its metadata.version compared with the base branch (checked when --base is given).",
    check(skill, ctx) {
      if (!ctx.base) return [];
      const changed = git(ctx.repo.root, ["diff", "--name-only", `${ctx.base}...HEAD`, "--", skill.relDir]);
      const uncommitted = git(ctx.repo.root, ["status", "--porcelain", "--", skill.relDir]);
      if (!changed?.trim() && !uncommitted?.trim()) return [];
      const before = git(ctx.repo.root, ["show", `${ctx.base}:${skill.relDir}/SKILL.md`]);
      if (before === undefined) return []; // new skill: nothing to compare with
      const previousMeta = (parseSkillMd(before).frontmatter?.["metadata"] ?? {}) as SkillMetadata;
      const current = metadataOf(skill).version;
      if (isGreater(current, previousMeta.version)) return [];
      const finding: Finding = {
        rule: "SKL-017",
        severity: "error",
        skill: skill.dirName,
        file: `${skill.relDir}/SKILL.md`,
        message: `skill changed since ${ctx.base} but metadata.version (${current ?? "unset"}) is not greater than ${previousMeta.version ?? "unset"}`,
      };
      return [finding];
    },
  },
];
