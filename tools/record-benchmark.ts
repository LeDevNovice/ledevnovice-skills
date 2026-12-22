#!/usr/bin/env node
/**
 * Turns a workspace benchmark.json (agentskills.io / skill-creator format) into the
 * committed evals/benchmark.json of a skill, with provenance (ADR-0004).
 *
 *   npm run benchmark:record -- <skill> <path/to/workspace/iteration-N/benchmark.json> \
 *     [--model <model-id>] [--runs <runs-per-eval>] [--agent claude-code] [--date YYYY-MM-DD]
 *
 * A benchmark written by `npm run evals` says what it measured (model, Claude Code
 * version, effort, runs, skill version): those values are used, and a --model that
 * contradicts them is refused. Any other benchmark needs --model and --runs.
 *
 * The baseline is "without_skill" for a new skill and "old_skill" when the run compared
 * against a snapshot of the previous version. The tool refuses a benchmark whose delta
 * does not match its two configurations.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import type { Measured } from "./lib/eval-runner.ts";
import { validateAgainst } from "./lib/schemas.ts";
import { loadSkill, metadataOf } from "./lib/skill.ts";

interface Stat { mean: number; stddev?: number }
interface Config { pass_rate: Stat; time_seconds?: Stat; tokens?: Stat; precision?: number }
interface Workspace {
  cases?: number;
  measured?: Partial<Measured>;
  run_summary: { with_skill: Config; without_skill?: Config; old_skill?: Config; delta: { pass_rate: number; time_seconds?: number; tokens?: number } };
}

function fail(message: string): never {
  console.error(`✗ ${message}`);
  process.exit(2);
}

export function toCommitted(workspace: Workspace, recorded: Record<string, unknown>): unknown {
  const summary = workspace.run_summary;
  const baselineKey = summary.old_skill ? "old_skill" : "without_skill";
  const baseline = summary.old_skill ?? summary.without_skill;
  if (!baseline) throw new Error("workspace benchmark has neither without_skill nor old_skill");
  const expected = summary.with_skill.pass_rate.mean - baseline.pass_rate.mean;
  if (Math.abs(expected - summary.delta.pass_rate) > 0.005) {
    throw new Error(`delta.pass_rate (${summary.delta.pass_rate}) does not match with_skill - ${baselineKey} (${expected.toFixed(3)})`);
  }
  return {
    recorded: { ...recorded, baseline: baselineKey },
    run_summary: { with_skill: summary.with_skill, baseline, delta: summary.delta },
  };
}

const isMain = import.meta.filename === process.argv[1];
if (isMain) {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      root: { type: "string", default: process.cwd() },
      model: { type: "string" },
      runs: { type: "string" },
      agent: { type: "string", default: "claude-code" },
      date: { type: "string", default: new Date().toISOString().slice(0, 10) },
    },
  });
  const [name, source] = positionals;
  if (!name || !source) fail("usage: npm run benchmark:record -- <skill> <workspace benchmark.json> [--model <id>] [--runs <n>]");
  const workspace = JSON.parse(readFileSync(resolve(source), "utf8")) as Workspace;
  const measured = workspace.measured ?? {};
  if (measured.note) fail("these runs replaced the skill with a sentence: the recorded baseline is the model alone");
  if (values.model && measured.model && values.model !== measured.model) fail(`--model ${values.model} contradicts the runs, which used ${measured.model}`);
  const model = measured.model ?? values.model;
  if (!model) fail("--model is required: a benchmark without its model is not evidence");
  const runs = measured.runs_per_eval ?? Number(values.runs);
  if (!Number.isInteger(runs) || runs < 1) fail("--runs must be the number of runs per eval (integer >= 1)");

  const root = resolve(values.root);
  const skillDir = join(root, "skills", name);
  if (!existsSync(join(skillDir, "SKILL.md"))) fail(`skills/${name} does not exist`);
  const skill = loadSkill(root, skillDir);
  const version = metadataOf(skill).version;
  if (!version) fail(`skills/${name} has no metadata.version`);
  const evals = JSON.parse(readFileSync(join(skillDir, "evals", "evals.json"), "utf8")) as { evals: unknown[] };

  if (workspace.cases !== undefined && workspace.cases < evals.evals.length) fail(`only ${workspace.cases} of ${evals.evals.length} evals are graded: finish the others first`);
  let committed: unknown;
  try {
    committed = toCommitted(workspace, {
    date: values.date,
    skill_version: measured.skill_version ?? version,
    model,
    agent: values.agent,
    ...(measured.agent_version ? { agent_version: measured.agent_version } : {}),
    ...(measured.effort ? { effort: measured.effort } : {}),
    runs_per_eval: runs,
    eval_count: evals.evals.length,
    });
  } catch (err) {
    fail((err as Error).message);
  }
  const errors = validateAgainst("benchmark", committed);
  if (errors.length > 0) fail(`result does not match schemas/benchmark.schema.json:\n  ${errors.join("\n  ")}`);
  writeFileSync(join(skillDir, "evals", "benchmark.json"), `${JSON.stringify(committed, null, 2)}\n`);
  console.log(`✓ skills/${name}/evals/benchmark.json recorded (delta ${(workspace.run_summary.delta.pass_rate * 100).toFixed(1)} pts). Run npm run catalog.`);
}
