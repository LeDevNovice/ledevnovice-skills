#!/usr/bin/env node
/**
 * Claude Code PreToolUse hook (Edit|Write|MultiEdit|NotebookEdit).
 *
 * Blocks agent edits to the files that define the rules, so an agent fixes the
 * skill instead of loosening the check (ADR-0007). A human lifts the guard for a
 * session with SKILLS_REPO_ALLOW_RULE_EDITS=1.
 *
 * Exit 0 allows the tool call; exit 2 blocks it and shows stderr to the agent.
 * This hook only sees file tools: CODEOWNERS and required CI checks remain the
 * real gate for every other way of changing a file.
 */
import { readFileSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";
import { toPosix } from "../lib/skill.ts";

export const PROTECTED: readonly RegExp[] = [
  /^schemas\//,
  /^tools\//,
  /^tests\//,
  /^template\//,
  /^\.claude\//,
  /^\.githooks\//,
  /^\.github\//,
  /^docs\/authoring\.md$/,
  /^docs\/adr\//,
  /^package(-lock)?\.json$/,
  /^tsconfig\.json$/,
];

export function decide(input: { tool_input?: Record<string, unknown>; cwd?: string }, env: NodeJS.ProcessEnv): { allow: boolean; reason?: string } {
  if (env["SKILLS_REPO_ALLOW_RULE_EDITS"] === "1") return { allow: true };
  const target = input.tool_input?.["file_path"] ?? input.tool_input?.["notebook_path"];
  if (typeof target !== "string") return { allow: true };
  const root = env["CLAUDE_PROJECT_DIR"] ?? input.cwd ?? process.cwd();
  const rel = toPosix(relative(root, isAbsolute(target) ? target : resolve(root, target)));
  if (rel.startsWith("..")) return { allow: true };
  const rule = PROTECTED.find((pattern) => pattern.test(rel));
  if (!rule) return { allow: true };
  return {
    allow: false,
    reason: `${rel} defines the house rules and is protected from agent edits (ADR-0007). Fix the skill so it passes the rule instead. If the rule itself must change, say so to the human: they decide, write an ADR, and relaunch with SKILLS_REPO_ALLOW_RULE_EDITS=1.`,
  };
}

if (import.meta.filename === process.argv[1]) {
  let input: { tool_input?: Record<string, unknown>; cwd?: string } = {};
  try {
    input = JSON.parse(readFileSync(0, "utf8")) as typeof input;
  } catch {
    process.exit(0); // not a hook payload: never block on our own parsing failure
  }
  const verdict = decide(input, process.env);
  if (!verdict.allow) {
    process.stderr.write(`${verdict.reason}\n`);
    process.exit(2);
  }
}
