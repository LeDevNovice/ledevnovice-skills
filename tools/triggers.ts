#!/usr/bin/env node
/**
 * Trigger evals (agentskills.io, "Optimizing skill descriptions").
 *
 *   npm run triggers -- skill <name> [--split train|validation|all]   one skill installed alone
 *   npm run triggers -- library                                        every skill installed: finds shadowing
 *
 * Options: --runs <n> (default 3), --agent claude-code|fake, --fixture <file> (fake agent),
 *          --threshold <0..1> (default 0.5).
 *
 * Use train results to revise a description and validation results only to check
 * that the change generalises. Results are written to evals-workspace/ (git-ignored).
 * A real run spends tokens: queries x runs agent turns.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { claudeCodeAgent, fakeAgent, type TriggerAgent } from "./lib/agents.ts";
import { DEFAULT_TRIGGER_RUNS, TRIGGER_RATE_THRESHOLD } from "./lib/policy.ts";
import { TRIGGER_FILES, loadTriggerFile } from "./lib/rules/evals.ts";
import { loadRepo } from "./lib/skill.ts";
import { findShadowing, scoreBySkill, type CaseResult, type Split, type TriggerCase } from "./lib/triggers.ts";
import type { Skill } from "./lib/types.ts";

function fail(message: string): never {
  console.error(`✗ ${message}`);
  process.exit(2);
}

function casesOf(skill: Skill, splits: Split[]): TriggerCase[] {
  const out: TriggerCase[] = [];
  TRIGGER_FILES.forEach((file, index) => {
    const split: Split = index === 0 ? "train" : "validation";
    if (!splits.includes(split)) return;
    const { queries, findings } = loadTriggerFile(skill, file);
    if (findings.length > 0) fail(`${skill.dirName}/${file}: ${findings.map((f) => f.message).join("; ")}`);
    for (const q of queries ?? []) out.push({ owner: skill.dirName, split, query: q.query, should_trigger: q.should_trigger });
  });
  return out;
}

async function runCases(agent: TriggerAgent, cases: TriggerCase[], installed: Skill[], runs: number): Promise<CaseResult[]> {
  const results: CaseResult[] = [];
  for (const [index, testCase] of cases.entries()) {
    const invoked: Record<string, number> = {};
    for (let run = 0; run < runs; run += 1) {
      for (const skill of await agent.invokedSkills(testCase.query, installed)) invoked[skill] = (invoked[skill] ?? 0) + 1;
    }
    results.push({ ...testCase, runs, invoked });
    process.stderr.write(`\r${index + 1}/${cases.length} queries`);
  }
  process.stderr.write("\n");
  return results;
}

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    root: { type: "string", default: process.cwd() },
    split: { type: "string", default: "all" },
    runs: { type: "string", default: String(DEFAULT_TRIGGER_RUNS) },
    agent: { type: "string", default: "claude-code" },
    fixture: { type: "string" },
    threshold: { type: "string", default: String(TRIGGER_RATE_THRESHOLD) },
  },
});

const [mode, name] = positionals;
const root = resolve(values.root);
const repo = loadRepo(root);
const runs = Number(values.runs);
const threshold = Number(values.threshold);
if (!Number.isInteger(runs) || runs < 1) fail("--runs must be an integer >= 1");
if (!(threshold > 0 && threshold < 1)) fail("--threshold must be between 0 and 1");
const splits: Split[] = values.split === "all" ? ["train", "validation"] : values.split === "train" || values.split === "validation" ? [values.split] : fail("--split must be train, validation or all");

let agent: TriggerAgent;
if (values.agent === "fake") agent = values.fixture ? fakeAgent(resolve(values.fixture)) : fail("--agent fake needs --fixture <file>");
else if (values.agent === "claude-code") agent = claudeCodeAgent();
else fail("--agent must be claude-code or fake");

let cases: TriggerCase[];
let installed: Skill[];
if (mode === "skill") {
  const skill = repo.skills.find((s) => s.dirName === name) ?? fail(`usage: triggers skill <name>; no skill named "${name ?? ""}"`);
  cases = casesOf(skill, splits);
  installed = [skill];
} else if (mode === "library") {
  cases = repo.skills.flatMap((skill) => casesOf(skill, splits));
  installed = repo.skills;
} else {
  fail("usage: triggers skill <name> | triggers library");
}
if (cases.length === 0) fail("no trigger queries found (evals/train_queries.json, evals/validation_queries.json)");

let results: CaseResult[];
try {
  results = await runCases(agent, cases, installed, runs);
} catch (err) {
  fail(`the agent could not be measured: ${(err as Error).message}`);
}
const scores = scoreBySkill(results, threshold);
const shadowing = mode === "library" ? findShadowing(results, threshold) : [];

for (const score of scores) {
  console.log(`${score.skill}: train ${score.train.passed}/${score.train.total}, validation ${score.validation.passed}/${score.validation.total}`);
  for (const f of score.failures) {
    console.log(`  ✗ [${f.split}] should_trigger=${f.should_trigger} rate=${((f.invoked[f.owner] ?? 0) / f.runs).toFixed(2)} "${f.query.slice(0, 80)}"`);
  }
}
for (const s of shadowing) console.log(`  ⇄ "${s.query.slice(0, 60)}": expected ${s.expected}, ${s.chosen} took it (${s.rate.toFixed(2)})`);

const outDir = join(root, "evals-workspace", "triggers");
mkdirSync(outDir, { recursive: true });
const outFile = join(outDir, `${mode}${name ? `-${name}` : ""}-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
writeFileSync(outFile, `${JSON.stringify({ mode, agent: agent.name, runs, threshold, results, scores, shadowing }, null, 2)}\n`);
console.log(`results: ${outFile}`);

const failed = scores.some((s) => s.failures.length > 0) || shadowing.length > 0;
process.exitCode = failed ? 1 : 0;
