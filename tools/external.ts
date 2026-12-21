#!/usr/bin/env node
/**
 * Runs the third-party validators on the repository. Each one is skipped with a
 * notice when it is not installed, unless --require names it (CI does).
 *
 *   node tools/external.ts [--require skills-ref,skill-validator,claude,gh,skillspector] [--only <tools>]
 *
 * Tools and what they add (docs/authoring.md, EXT rules):
 *   skills-ref       reference validator of the Agent Skills spec, per skill (EXT-001)
 *   skill-validator  structure, tokens, orphan files, links, contamination (EXT-002)
 *   claude           claude plugin validate: the full marketplace format (EXT-003)
 *   gh               gh skill publish --dry-run: what installers will see (EXT-004)
 *   skillspector     static security scan of each skill, no LLM (EXT-005)
 */
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { loadRepo } from "./lib/skill.ts";

interface Tool {
  id: string;
  rule: string;
  binary: string;
  run(root: string, skillDirs: string[]): number;
}

function exec(binary: string, args: string[], cwd: string): number {
  const result = spawnSync(binary, args, { cwd, stdio: "inherit" });
  return result.status ?? 1;
}

function installed(binary: string): boolean {
  return spawnSync(binary, ["--version"], { stdio: "ignore" }).status === 0;
}

const TOOLS: Tool[] = [
  {
    id: "skills-ref",
    rule: "EXT-001",
    binary: "skills-ref",
    run: (root, dirs) => dirs.reduce((worst, dir) => Math.max(worst, exec("skills-ref", ["validate", dir], root)), 0),
  },
  {
    id: "skill-validator",
    rule: "EXT-002",
    binary: "skill-validator",
    // evals/ is our convention (ADR-0004); links are checked weekly, not on every commit, so CI does not flake on remote sites.
    run: (root, dirs) => (dirs.length === 0 ? 0 : exec("skill-validator", ["check", "skills", "--strict", "--allow-dirs=evals", "--skip=links"], root)),
  },
  {
    id: "claude",
    rule: "EXT-003",
    binary: "claude",
    run: (root) => exec("claude", ["plugin", "validate", "."], root),
  },
  {
    id: "gh",
    rule: "EXT-004",
    binary: "gh",
    run: (root, dirs) => (dirs.length === 0 ? 0 : exec("gh", ["skill", "publish", "--dry-run"], root)),
  },
  {
    id: "skillspector",
    rule: "EXT-005",
    binary: "skillspector",
    run: (root, dirs) => dirs.reduce((worst, dir) => Math.max(worst, exec("skillspector", ["scan", dir, "--no-llm", "--fail-on-incomplete"], root)), 0),
  },
];

const { values } = parseArgs({
  options: {
    root: { type: "string", default: process.cwd() },
    require: { type: "string", default: "" },
    only: { type: "string", default: "" },
  },
});

const ids = new Set(TOOLS.map((t) => t.id));
const required = values.require.split(",").filter(Boolean);
const only = values.only.split(",").filter(Boolean);
for (const id of [...required, ...only]) {
  if (!ids.has(id)) {
    console.error(`unknown tool "${id}" (known: ${[...ids].join(", ")})`);
    process.exit(2);
  }
}

const root = resolve(values.root);
const skillDirs = loadRepo(root).skills.map((s) => s.relDir);
let failed = false;
for (const tool of TOOLS) {
  if (only.length > 0 && !only.includes(tool.id)) continue;
  if (!installed(tool.binary)) {
    if (required.includes(tool.id)) {
      console.error(`✗ ${tool.rule} ${tool.id} is required but not installed`);
      failed = true;
    } else {
      console.log(`- ${tool.rule} ${tool.id} not installed, skipped`);
    }
    continue;
  }
  console.log(`▶ ${tool.rule} ${tool.id}`);
  const status = tool.run(root, skillDirs);
  console.log(status === 0 ? `✓ ${tool.rule} ${tool.id}` : `✗ ${tool.rule} ${tool.id} (exit ${status})`);
  if (status !== 0) failed = true;
}
process.exitCode = failed ? 1 : 0;
