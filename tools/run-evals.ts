#!/usr/bin/env node
/**
 * Output-quality benchmark of one skill with Claude Code (`claude -p`), resumable
 * and safe to split across usage-limit windows (docs/evaluating.md).
 *
 *   npm run evals -- <skill> --workspace <dir> [--stage all|review|grade|report|status]
 *     [--only 7,8] [--runs 3] [--model opus] [--allow-exec] [--stop-at 80]
 *     [--max-runs <n>] [--iteration 1] [--timeout-min 20]
 *
 * Every finished run is saved in <skill>-workspace/iteration-<n>/ (git-ignored) and
 * skipped next time. The command stops before the next run when the plan reports
 * --stop-at percent of a usage window used, and right away when a limit rejects a
 * run (that run is discarded). Exit codes: 0 done, 3 paused (run it again later),
 * 1 failure, 2 usage error.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import {
  CONFIGS, buildReport, caseDirOf, repoPathOf, setupProblem, gradeArgs, gradePrompt, installSkill, parseGrade, planRuns, prepareCase,
  readSavedRuns, reportMarkdown, reviewArgs, reviewPrompt, runClaude, runFile, saveJson, scoreGrade, shuffle, toSavedRun,
  type Config, type EvalCase, type ReviewSetup, type StreamSummary,
} from "./lib/eval-runner.ts";
import { loadSkill, metadataOf } from "./lib/skill.ts";

const PAUSED = 3;

function fail(message: string, code = 2): never {
  console.error(`✗ ${message}`);
  process.exit(code);
}

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    root: { type: "string", default: process.cwd() },
    workspace: { type: "string" },
    stage: { type: "string", default: "all" },
    only: { type: "string" },
    runs: { type: "string", default: "3" },
    model: { type: "string", default: "opus" },
    "allow-exec": { type: "boolean", default: false },
    "stop-at": { type: "string", default: "80" },
    "max-runs": { type: "string" },
    iteration: { type: "string", default: "1" },
    "timeout-min": { type: "string", default: "20" },
    claude: { type: "string", default: process.env["TRIGGERS_CLAUDE_BIN"] ?? "claude" },
    "claude-arg": { type: "string", multiple: true, default: [] },
  },
});

const skillName = positionals[0] ?? "";
if (!skillName) fail("usage: npm run evals -- <skill> --workspace <dir> [--stage all|review|grade|report|status]");
const stage = values.stage;
if (!["all", "review", "grade", "report", "status"].includes(stage)) fail(`unknown --stage ${stage}`);
const runs = Number(values.runs);
const stopAt = Number(values["stop-at"]) / 100;
const maxRuns = values["max-runs"] === undefined ? Infinity : Number(values["max-runs"]);
const timeoutMs = Number(values["timeout-min"]) * 60_000;
if (!Number.isInteger(runs) || runs < 1) fail("--runs must be a positive integer");
if (!(stopAt > 0 && stopAt <= 1)) fail("--stop-at must be a percentage between 1 and 100");
if (!(maxRuns > 0)) fail("--max-runs must be positive");
const only = values.only?.split(",").map(Number);
if (only?.some((n) => !Number.isInteger(n))) fail("--only takes eval ids separated by commas, e.g. 7,8,9");

const root = resolve(values.root);
const skill = loadSkill(root, join(root, "skills", skillName));
if (!skill.raw) fail(`skills/${skillName}/SKILL.md not found`);
const evalsPath = join(skill.dir, "evals", "evals.json");
if (!existsSync(evalsPath)) fail(`${evalsPath} not found`);
const evals = (JSON.parse(readFileSync(evalsPath, "utf8")) as { evals: EvalCase[] }).evals;
if (only?.some((id) => !evals.some((e) => e.id === id))) fail(`--only names an eval id that is not in evals.json`);
const iterationDir = join(root, `${skillName}-workspace`, `iteration-${values.iteration}`);
const version = metadataOf(skill).version ?? "0.0.0";

// Every batch of one iteration must measure the same thing.
const manifestPath = join(iterationDir, "iteration.json");
const manifest = { skill: skillName, skill_version: version, model: values.model, runs, allow_exec: values["allow-exec"] };
if (stage !== "status" && stage !== "report") {
  if (existsSync(manifestPath)) {
    const saved = JSON.parse(readFileSync(manifestPath, "utf8")) as typeof manifest;
    for (const key of Object.keys(manifest) as (keyof typeof manifest)[]) {
      if (saved[key] !== manifest[key]) fail(`iteration-${values.iteration} was started with ${key}=${String(saved[key])}, not ${String(manifest[key])}. Use the same options, or a new --iteration.`);
    }
  } else saveJson(manifestPath, manifest);
}

const workspace = values.workspace ? resolve(values.workspace) : undefined;
const setup: ReviewSetup = { skillName, skillDir: skill.dir, model: values.model, allowExec: values["allow-exec"] };
const selected = evals.filter((e) => !only || only.includes(e.id));
let claudeCalls = 0;

function needWorkspace(): string {
  if (!workspace) fail("--workspace <dir> is required for this stage (the folder built by the skill's evals/build_workspaces.sh)");
  if (!existsSync(workspace)) fail(`${workspace} does not exist`);
  return workspace;
}

/** A limit rejected the run: nothing it produced counts, so stop right away. */
function exitOnLimit(s: StreamSummary): void {
  if (!s.limitHit) return;
  const when = s.resetsAt ? ` It resets at ${new Date(s.resetsAt * 1000).toLocaleString()}.` : "";
  console.log(`⏸ usage limit reached: this run was discarded.${when} Run the same command again after the reset.`);
  process.exit(PAUSED);
}

/** After a saved run: false when the plan reports --stop-at percent of a window used. */
function belowStopAt(s: StreamSummary): boolean {
  if (s.utilization === undefined || s.utilization < stopAt) return true;
  const window = s.window ? `the ${s.window} window` : "a usage window";
  console.log(`⏸ ${(s.utilization * 100).toFixed(0)}% of ${window} used (stop at ${values["stop-at"]}%). Run the same command again after the reset.`);
  return false;
}

let batchCost = 0;
function costNote(cost: number | undefined): string {
  if (cost === undefined) return "";
  batchCost += cost;
  return `, ~$${cost.toFixed(2)} (this batch ~$${batchCost.toFixed(2)})`;
}

function budgetLeft(): boolean {
  if (claudeCalls < maxRuns) return true;
  console.log(`⏸ --max-runs ${maxRuns} reached. Run the same command again to continue.`);
  return false;
}

async function review(): Promise<boolean> {
  const ws = needWorkspace();
  const todo = planRuns(selected, runs).filter((item) => !existsSync(runFile(iterationDir, item)));
  console.log(`reviews: ${todo.length} to run`);
  let failures = 0;
  for (const item of todo) {
    if (!budgetLeft()) return false;
    const e = evals.find((x) => x.id === item.evalId)!;
    const run = prepareCase(ws, caseDirOf(e.prompt));
    try {
      const skillHome = item.config === "with_skill" ? installSkill(run.root, setup) : "";
      const started = Date.now();
      claudeCalls++;
      const s = await runClaude({
        command: values.claude, leadingArgs: values["claude-arg"], args: reviewArgs(item.config, setup, skillHome),
        prompt: reviewPrompt(e, item.config, join(run.root, "cases"), setup), cwd: join(run.root, "cases", repoPathOf(e.prompt) ?? ""), timeoutMs,
      });
      exitOnLimit(s);
      const problem = setupProblem(s);
      if (problem) {
        const kept = join(iterationDir, "rejected", String(item.evalId), `${item.config}-${item.run}-${Date.now()}.json`);
        saveJson(kept, { ...toSavedRun(item, s, skillName, Date.now() - started), denials: s.denials, problem });
        fail(`eval ${item.evalId} ${item.config} #${item.run}: ${problem}. Not counted; the reply is kept in ${kept}.`, 1);
      }
      if (s.isError || !s.text.trim()) {
        console.error(`✗ eval ${item.evalId} ${item.config} #${item.run}: ${s.errorText || s.stderr.trim().slice(0, 300) || "empty reply"}`);
        if (++failures >= 2) fail("two failed runs in a row: fix the cause above, then run the command again", 1);
        continue;
      }
      failures = 0;
      if (item.config === "with_skill" && !s.loadedSkills.includes(skillName)) fail(`Claude Code did not load ${skillName} in the with_skill run: setup problem, nothing saved`, 1);
      if (item.config === "without_skill" && s.loadedSkills.length > 0) fail(`skills were loaded in a without_skill run (${s.loadedSkills.join(", ")}): nothing saved`, 1);
      const saved = { ...toSavedRun(item, s, skillName, Date.now() - started), denials: s.denials };
      saveJson(runFile(iterationDir, item), saved);
      const tokens = saved.tokens ? `, ${Math.round(saved.tokens / 1000)}k tokens` : "";
      const used = (item.config === "with_skill" && !saved.skill_used ? " (skill not invoked)" : "") + (s.denials.length ? ` (${s.denials.length} refused command(s))` : "");
      console.log(`✓ eval ${item.evalId} ${item.config} #${item.run}${tokens}${costNote(saved.cost_usd)}${used}`);
      if (!belowStopAt(s)) return false;
    } finally {
      run.cleanUp();
    }
  }
  return true;
}

async function grade(): Promise<boolean> {
  const ws = needWorkspace();
  for (const e of selected) {
    const gradePath = join(iterationDir, "grades", `${e.id}.json`);
    if (existsSync(gradePath)) continue;
    const saved = readSavedRuns(iterationDir, e.id);
    if (saved.length < runs * CONFIGS.length) {
      console.log(`- eval ${e.id}: ${saved.length}/${runs * CONFIGS.length} reviews, not graded yet`);
      continue;
    }
    if (!budgetLeft()) return false;
    const order = shuffle(saved, e.id * 1000 + Number(values.iteration));
    const labelled = order.map((r, i) => ({ label: `R${i + 1}`, reply: r.reply }));
    const mapping = Object.fromEntries(order.map((r, i) => [`R${i + 1}`, { config: r.config, run: r.run, skill_used: r.skill_used }]));
    const run = prepareCase(ws, caseDirOf(e.prompt));
    try {
      claudeCalls++;
      const s = await runClaude({
        command: values.claude, leadingArgs: values["claude-arg"], args: gradeArgs(values.model),
        prompt: gradePrompt(e, join(run.root, "cases"), labelled), cwd: join(run.root, "cases", repoPathOf(e.prompt) ?? ""), timeoutMs,
      });
      exitOnLimit(s);
      const problem = setupProblem(s);
      if (problem) fail(`eval ${e.id} grader: ${problem}. Nothing saved.`, 1);
      const g = s.isError ? undefined : parseGrade(s);
      if (!g) fail(`eval ${e.id}: the grader returned no usable grade: ${s.errorText || s.text.slice(0, 300)}`, 1);
      saveJson(gradePath, { mapping, grade: g, model: s.model, tokens: s.tokens, date: new Date().toISOString() });
      console.log(`✓ eval ${e.id} graded${costNote(s.costUsd)}`);
      if (!belowStopAt(s)) return false;
    } finally {
      run.cleanUp();
    }
  }
  return true;
}

function report(): void {
  const scored = evals.flatMap((e) => {
    const path = join(iterationDir, "grades", `${e.id}.json`);
    if (!existsSync(path)) return [];
    const { mapping, grade: g } = JSON.parse(readFileSync(path, "utf8")) as { mapping: Record<string, { config: Config; run: number; skill_used: boolean }>; grade: Parameters<typeof scoreGrade>[1] };
    return scoreGrade(e.id, g, mapping);
  });
  const graded = new Set(scored.map((r) => r.evalId)).size;
  if (graded === 0) fail("no graded eval yet: run the review and grade stages first", 1);
  const gradedIds = new Set(scored.map((x) => x.evalId));
  const tokens: Partial<Record<Config, number[]>> = {};
  for (const id of gradedIds) for (const saved of readSavedRuns(iterationDir, id)) if (saved.tokens) (tokens[saved.config] ??= []).push(saved.tokens);
  const r = buildReport(scored, tokens);
  saveJson(join(iterationDir, "benchmark.json"), r);
  const md = reportMarkdown(r, skillName, values.model);
  writeFileSync(join(iterationDir, "summary.md"), md);
  console.log(md);
  if (graded < evals.length) console.log(`⚠ ${graded}/${evals.length} evals graded: finish the others before recording this benchmark.`);
  else console.log(`Record it: npm run benchmark:record -- ${skillName} ${join(iterationDir, "benchmark.json")} --model <model id> --runs ${runs}`);
}

function status(): void {
  for (const e of evals) {
    const done = readSavedRuns(iterationDir, e.id).length;
    const graded = existsSync(join(iterationDir, "grades", `${e.id}.json`));
    console.log(`eval ${String(e.id).padStart(2)} ${caseDirOf(e.prompt) ?? ""}: ${done}/${runs * CONFIGS.length} reviews${graded ? ", graded" : ""}`);
  }
}

if (stage === "status") status();
else if (stage === "report") report();
else {
  let done = true;
  if (stage === "all" || stage === "review") done = await review();
  if (done && (stage === "all" || stage === "grade")) done = await grade();
  if (!done) process.exit(PAUSED);
  if (stage === "all") report();
}
