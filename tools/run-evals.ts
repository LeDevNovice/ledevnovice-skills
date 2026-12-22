#!/usr/bin/env node
/**
 * Output-quality benchmark of one skill with Claude Code (`claude -p`), resumable
 * and safe to split across usage-limit windows (docs/evaluating.md).
 *
 *   npm run evals -- <skill> --workspace <dir> [--stage all|review|grade|report|status]
 *     [--only 7,8] [--runs 1] [--model opus] [--effort <level>] [--allow-exec]
 *     [--stop-at 80] [--max-runs <n>] [--iteration 1] [--timeout-min 20]
 *   npm run evals -- <skill> --workspace <dir> --baseline-only --model <exact id>
 *
 *   npm run evals -- <skill> --workspace <dir> --iteration <new> --note "<sentence>"
 *     --reuse-skill-runs <iteration>
 *
 * --note tests whether one sentence in the request does the job of the skill: it is
 * added to the runs without the skill. --reuse-skill-runs takes the first review with
 * the skill of each case from another iteration, so one grader compares both.
 *
 * --baseline-only is the control for a new model (ADR-0010): it runs the cases
 * without the skill and compares them with the recorded evals/benchmark.json.
 *
 * Every finished run is saved in <skill>-workspace/iteration-<n>/ (git-ignored) and
 * skipped next time. The command stops before the next run when the plan reports
 * --stop-at percent of a usage window used, and right away when a limit rejects a
 * run (that run is discarded). Exit codes: 0 done, 3 paused (run it again later),
 * 1 failure, 2 usage error.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import {
  CONFIGS, buildReport, caseDirOf, completeClone, controlVerdict, repoPathOf, setupProblem, gradeArgs, gradePrompt, installSkill, parseGrade, planRuns, prepareCase,
  readSavedRuns, reportMarkdown, reviewArgs, reviewPrompt, runClaude, runFile, saveJson, savedModel, scoreGrade, shuffle, toSavedRun,
  type Config, type EvalCase, type Measured, type Quality, type ReviewSetup, type StreamSummary,
} from "./lib/eval-runner.ts";
import { OUTGROWN_MARGIN } from "./lib/policy.ts";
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
    runs: { type: "string", default: "1" },
    effort: { type: "string" },
    "baseline-only": { type: "boolean", default: false },
    note: { type: "string" },
    "reuse-skill-runs": { type: "string" },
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
const control = values["baseline-only"];
const configs: readonly Config[] = control ? ["without_skill"] : CONFIGS;
// An alias such as "opus" moves to the next model on its own: a control names its model.
if (control && !/\d/.test(values.model)) fail("--baseline-only needs the exact model id (--model claude-opus-5-6), not an alias");
const note = values.note?.trim() ?? "";
if (control && (note || values["reuse-skill-runs"])) fail("--baseline-only measures the model alone: it takes neither --note nor --reuse-skill-runs");
const iterationName = control ? `control-${values.model.replace(/[^\w.-]/g, "_")}` : `iteration-${values.iteration}`;
const iterationDir = join(root, `${skillName}-workspace`, iterationName);
const version = metadataOf(skill).version ?? "0.0.0";

// Every batch of one iteration must measure the same thing. The number of runs may
// differ between batches: the report weighs every case the same (ADR-0010).
const manifestPath = join(iterationDir, "iteration.json");
const manifest = { skill: skillName, skill_version: version, model: values.model, effort: values.effort ?? "default", note, allow_exec: values["allow-exec"] };
if (stage !== "status" && stage !== "report") {
  if (existsSync(manifestPath)) {
    const saved = JSON.parse(readFileSync(manifestPath, "utf8")) as Partial<typeof manifest>;
    saved.effort ??= "default"; // iterations started before --effort existed
    saved.note ??= "";
    for (const key of Object.keys(manifest) as (keyof typeof manifest)[]) {
      if (saved[key] !== manifest[key]) fail(`${iterationName} was started with ${key}=${String(saved[key])}, not ${String(manifest[key])}. Use the same options, or a new --iteration.`);
    }
  } else saveJson(manifestPath, manifest);
}

/** Copies the first review with the skill of each case, never over an existing one. */
function reuseSkillRuns(from: string): void {
  const source = join(root, `${skillName}-workspace`, `iteration-${from}`);
  if (source === iterationDir) fail("--reuse-skill-runs needs another iteration than the current one");
  const options = existsSync(join(source, "iteration.json")) ? (JSON.parse(readFileSync(join(source, "iteration.json"), "utf8")) as Partial<typeof manifest>) : fail(`${source} is not an iteration`);
  if (options.allow_exec !== manifest.allow_exec || (options.effort ?? "default") !== manifest.effort) fail(`iteration-${from} used other options (allow_exec=${String(options.allow_exec)}, effort=${options.effort ?? "default"}): the comparison would not be fair`);
  for (const e of evals) {
    const item = { evalId: e.id, config: "with_skill" as const, run: 1 };
    const to = runFile(iterationDir, item);
    if (existsSync(to)) continue;
    if (!existsSync(runFile(source, item))) fail(`iteration-${from} has no review with the skill for eval ${e.id}`);
    mkdirSync(dirname(to), { recursive: true });
    copyFileSync(runFile(source, item), to);
  }
}
if (values["reuse-skill-runs"] && ["all", "review"].includes(stage)) reuseSkillRuns(values["reuse-skill-runs"]);

const workspace = values.workspace ? resolve(values.workspace) : undefined;
function modelOfSavedRuns(): string | undefined {
  try {
    return savedModel(evals.flatMap((e) => readSavedRuns(iterationDir, e.id)));
  } catch (err) {
    fail((err as Error).message, 1);
  }
}

// "opus" may name another model today than when the iteration started: later
// batches ask for the exact model of the saved runs.
let iterationModel = stage === "status" ? undefined : modelOfSavedRuns();
if (iterationModel && iterationModel !== values.model && ["all", "review", "grade"].includes(stage)) console.log(`model: ${iterationModel} (the one this iteration started with)`);
const model = iterationModel ?? values.model;
const setup: ReviewSetup = { skillName, skillDir: skill.dir, model, allowExec: values["allow-exec"], effort: values.effort, note };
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

const completed = new Set<string>();

/** Makes sure every file of the case is on this machine, once per command. */
function completeCase(ws: string, e: EvalCase): void {
  const repo = repoPathOf(e.prompt);
  if (!repo || completed.has(repo)) return;
  completed.add(repo);
  if (!existsSync(join(ws, repo))) fail(`eval ${e.id}: ${join(ws, repo)} does not exist. Build this case first.`);
  try {
    const n = completeClone(join(ws, repo));
    if (n > 0) console.log(`  eval ${e.id}: downloaded ${n} missing files`);
  } catch (err) {
    fail((err as Error).message, 1);
  }
}

/** The raw events of a call: whatever the runner misreads can be recovered without paying again. */
function keepStream(name: string, lines: string[]): void {
  mkdirSync(join(iterationDir, "streams"), { recursive: true });
  writeFileSync(join(iterationDir, "streams", `${name}-${Date.now()}.jsonl`), `${lines.join("\n")}\n`);
}

const clock = (): string => new Date().toTimeString().slice(0, 5);

async function review(): Promise<boolean> {
  const ws = needWorkspace();
  const todo = planRuns(selected, runs, undefined, configs).filter((item) => !existsSync(runFile(iterationDir, item)));
  console.log(`reviews: ${todo.length} to run`);
  let failures = 0;
  for (const item of todo) {
    if (!budgetLeft()) return false;
    const e = evals.find((x) => x.id === item.evalId)!;
    completeCase(ws, e);
    console.log(`… ${clock()} eval ${item.evalId} ${item.config} #${item.run} started (up to ${values["timeout-min"]} min)`);
    const run = prepareCase(ws, caseDirOf(e.prompt));
    try {
      const skillHome = item.config === "with_skill" ? installSkill(run.root, setup) : "";
      const started = Date.now();
      claudeCalls++;
      const s = await runClaude({
        command: values.claude, leadingArgs: values["claude-arg"], args: reviewArgs(item.config, setup, skillHome),
        prompt: reviewPrompt(e, item.config, join(run.root, "cases"), setup), cwd: join(run.root, "cases", repoPathOf(e.prompt) ?? ""), timeoutMs,
      });
      keepStream(`${item.evalId}-${item.config}-${item.run}`, s.lines);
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
      if (s.model) {
        const wanted = iterationModel ?? (control ? values.model : undefined);
        if (wanted && !s.model.startsWith(wanted)) fail(`eval ${item.evalId}: Claude Code answered with ${s.model}, not ${wanted}. Nothing saved: one iteration measures one model.`, 1);
        iterationModel ??= s.model;
      }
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
    const saved = readSavedRuns(iterationDir, e.id);
    if (configs.some((c) => saved.filter((r) => r.config === c).length < runs)) {
      if (!existsSync(gradePath)) console.log(`- eval ${e.id}: ${saved.length}/${runs * configs.length} reviews, not graded yet`);
      continue;
    }
    // Graded already, unless runs were added since.
    if (existsSync(gradePath) && Object.keys((JSON.parse(readFileSync(gradePath, "utf8")) as { mapping: object }).mapping).length >= saved.length) continue;
    if (!budgetLeft()) return false;
    completeCase(ws, e);
    console.log(`… ${clock()} eval ${e.id} grading started`);
    const order = shuffle(saved, e.id * 1000 + Number(values.iteration));
    const labelled = order.map((r, i) => ({ label: `R${i + 1}`, reply: r.reply }));
    const mapping = Object.fromEntries(order.map((r, i) => [`R${i + 1}`, { config: r.config, run: r.run, skill_used: r.skill_used }]));
    const run = prepareCase(ws, caseDirOf(e.prompt));
    try {
      claudeCalls++;
      const s = await runClaude({
        command: values.claude, leadingArgs: values["claude-arg"], args: gradeArgs(iterationModel ?? model),
        prompt: gradePrompt(e, join(run.root, "cases"), labelled), cwd: join(run.root, "cases", repoPathOf(e.prompt) ?? ""), timeoutMs,
      });
      keepStream(`${e.id}-grade`, s.lines);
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
  const savedRuns = [...gradedIds].flatMap((id) => readSavedRuns(iterationDir, id));
  const r = buildReport(scored, savedRuns.flatMap((s) => (s.tokens ? [{ evalId: s.evalId, config: s.config, tokens: s.tokens }] : [])));
  const started = existsSync(manifestPath) ? (JSON.parse(readFileSync(manifestPath, "utf8")) as Partial<typeof manifest>) : {};
  const versions = [...new Set(savedRuns.flatMap((s) => (s.agent_version ? [s.agent_version] : [])))];
  const measured: Measured = {
    skill_version: started.skill_version ?? version,
    ...(iterationModel ? { model: iterationModel } : {}),
    ...(versions.length ? { agent_version: versions.join(", ") } : {}),
    effort: started.effort ?? "default",
    ...(started.note ? { note: started.note } : {}),
    runs_per_eval: Math.min(...[...gradedIds].flatMap((id) => configs.map((c) => scored.filter((s) => s.evalId === id && s.config === c).length))),
  };
  if (control) return reportControl(r.run_summary.without_skill, graded, measured);
  r.measured = measured;
  saveJson(join(iterationDir, "benchmark.json"), r);
  const md = reportMarkdown(r, skillName, iterationModel ?? values.model);
  writeFileSync(join(iterationDir, "summary.md"), md);
  console.log(md);
  if (graded < evals.length) console.log(`⚠ ${graded}/${evals.length} evals graded: finish the others before recording this benchmark.`);
  else if (measured.note) console.log("A comparison with one sentence, not with the model alone: note it in evals/results.md, it is not recorded.");
  else console.log(`Record it: npm run benchmark:record -- ${skillName} "${relative(root, join(iterationDir, "benchmark.json")).replaceAll("\\", "/")}"${iterationModel ? "" : " --model <model id>"}`);
}

/** The model alone against the recorded benchmark: advice for a human, never a gate. */
function reportControl(alone: Quality, graded: number, measured: Measured): void {
  if (graded < evals.length) return console.log(`⚠ ${graded}/${evals.length} evals graded: no verdict until every case is, because cases differ in difficulty.`);
  const path = join(skill.dir, "evals", "benchmark.json");
  if (!existsSync(path)) fail("no evals/benchmark.json to compare with: record a benchmark with and without the skill first", 1);
  const recorded = JSON.parse(readFileSync(path, "utf8")) as { recorded: { model: string; date: string; baseline: string }; run_summary: { with_skill: Quality; baseline: Quality } };
  if (recorded.recorded.baseline !== "without_skill") fail("the recorded baseline is an older version of the skill, not the model alone: record a without_skill benchmark first", 1);
  const { verdict, reason } = controlVerdict(alone, recorded.run_summary, OUTGROWN_MARGIN);
  saveJson(join(iterationDir, "control.json"), { date: new Date().toISOString().slice(0, 10), measured, alone, compared_with: recorded, verdict, reason });
  const next = {
    outgrown: "Retire it: set metadata.status to deprecated, and keep these figures in evals/results.md.",
    gap: "Keep the skill. Nothing more to run.",
    unclear: `Measure both sides on this model: npm run evals -- ${skillName} --workspace <dir> --iteration <new number> --model ${values.model}`,
  }[verdict];
  console.log(`\n${verdict}: ${reason}.\nCompared with ${recorded.recorded.model}, ${recorded.recorded.date}. ${next}`);
}

function status(): void {
  for (const e of evals) {
    const done = readSavedRuns(iterationDir, e.id).length;
    const graded = existsSync(join(iterationDir, "grades", `${e.id}.json`));
    console.log(`eval ${String(e.id).padStart(2)} ${caseDirOf(e.prompt) ?? ""}: ${done} review(s) saved, ${runs * configs.length} wanted${graded ? ", graded" : ""}`);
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
