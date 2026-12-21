#!/usr/bin/env node
/**
 * Claude Code PostToolUse hook (Edit|Write|MultiEdit).
 *
 * After an agent edits a file inside skills/<name>/, runs the skill rules on that
 * skill and, if any error remains, returns them to the agent (exit 2 shows stderr
 * to the agent) so it corrects the skill in the same session. The write itself
 * has already happened; the commit hook and CI are what block.
 */
import { readFileSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";
import { runRules } from "../lib/rules/index.ts";
import { format } from "../lib/report.ts";
import { loadRepo, toPosix } from "../lib/skill.ts";

export function skillOf(root: string, target: string): string | undefined {
  const rel = toPosix(relative(root, isAbsolute(target) ? target : resolve(root, target)));
  return /^skills\/([^/]+)\//.exec(rel)?.[1];
}

export function lintAfterEdit(root: string, target: string): string | undefined {
  const skill = skillOf(root, target);
  if (!skill) return undefined;
  const repo = loadRepo(root);
  if (!repo.skills.some((s) => s.dirName === skill)) return undefined;
  const errors = runRules(repo, { onlySkill: skill }).filter((f) => f.severity === "error");
  if (errors.length === 0) return undefined;
  return `skills/${skill} still breaks ${errors.length} house rule(s) (docs/authoring.md):\n${format(errors, "text")}`;
}

if (import.meta.filename === process.argv[1]) {
  let input: { tool_input?: Record<string, unknown>; cwd?: string } = {};
  try {
    input = JSON.parse(readFileSync(0, "utf8")) as typeof input;
  } catch {
    process.exit(0);
  }
  const target = input.tool_input?.["file_path"];
  if (typeof target === "string") {
    const root = process.env["CLAUDE_PROJECT_DIR"] ?? input.cwd ?? process.cwd();
    const message = lintAfterEdit(root, target);
    if (message) {
      process.stderr.write(`${message}\n`);
      process.exit(2);
    }
  }
}
