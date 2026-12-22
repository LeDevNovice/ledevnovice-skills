import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildReport, caseDirOf, completeClone, controlVerdict, planRuns, repoPathOf, scoreGrade, setupProblem, shuffle, summarizeEvalStream } from "../tools/lib/eval-runner.ts";
import { toCommitted } from "../tools/record-benchmark.ts";
import { addSkill, git, makeRepo, node, writeJson } from "./helpers.ts";

const EVALS = {
  skill_name: "reviewing-things",
  evals: [
    { id: 1, prompt: "Review WORKSPACE/case-a/repo please", expected_output: "Finds the bug", assertions: ["Finds the bug", "Verdict is Changes requested"] },
    { id: 2, prompt: "Review WORKSPACE/case-b/repo please", expected_output: "Approves", assertions: ["Approves"] },
    { id: 3, prompt: "Review WORKSPACE/case-c/repo please", expected_output: "Approves", assertions: ["Approves"] },
  ],
};

/**
 * A fake Claude Code, run by this Node binary on every OS. It reports the skills
 * it finds like the real one, answers as a reviewer or, with --json-schema, as a
 * grader that passes every assertion of the replies written with the skill.
 * FAKE_STATE counts calls; FAKE_LIMIT_AT and FAKE_WARN_AT simulate the plan limit;
 * FAKE_PERSONAL_SKILLS plays skills installed in the user's own ~/.claude;
 * FAKE_DENY_READ plays a permission setup that refuses every read, and
 * FAKE_DENY_ONE_GIT a single refused command that the agent works around.
 */
const FAKE = String.raw`
import { existsSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
const out = (o) => process.stdout.write(JSON.stringify(o) + "\n");
const args = process.argv.slice(2);
const prompt = readFileSync(0, "utf8");
const state = process.env.FAKE_STATE;
const n = (existsSync(state) ? Number(readFileSync(state, "utf8")) : 0) + 1;
writeFileSync(state, String(n));
const target = (prompt.match(/Review (.+?) please/) ?? [])[1];
// The runner must start the agent inside the repository: no cd, no git elsewhere.
if (!target || realpathSync(process.cwd()) !== realpathSync(target)) { out({ type: "result", is_error: true, result: "not started in the repository: " + process.cwd() }); process.exit(1); }
if (process.env.FAKE_DENY_READ) {
  out({ type: "result", is_error: false, result: "I couldn't review this: every read was denied.", permission_denials: [{ tool_name: "Read", tool_input: { file_path: target + "/x" } }, { tool_name: "Bash", tool_input: { command: "pip install x" } }] });
  process.exit(0);
}
const denials = process.env.FAKE_DENY_ONE_GIT ? [{ tool_name: "Bash", tool_input: { command: "cd elsewhere && git log" } }] : [];
const addDirs = args.flatMap((a, i) => (a === "--add-dir" ? [args[i + 1] + "/.claude/skills"] : []));
const personal = (process.env.FAKE_PERSONAL_SKILLS ?? "").split(",").filter(Boolean);
const skills = args.includes("--disable-slash-commands") ? [] : [...personal, ...addDirs.flatMap((d) => (existsSync(d) ? readdirSync(d) : []))];
out({ type: "system", subtype: "init", model: process.env.FAKE_MODEL ?? "fake-model", claude_code_version: "9.9.9", skills });
if (process.env.FAKE_LOG) writeFileSync(process.env.FAKE_LOG, JSON.stringify(args) + "\n", { flag: "a" });
if (process.env.FAKE_PROMPTS && prompt.includes("Environment notes")) writeFileSync(process.env.FAKE_PROMPTS, JSON.stringify(prompt) + "\n", { flag: "a" });
if (Number(process.env.FAKE_LIMIT_AT) === n) {
  out({ type: "rate_limit_event", rate_limit_info: { status: "rejected", resetsAt: 1900000000 } });
  out({ type: "result", subtype: "success", is_error: true, api_error_status: 429, result: "You've hit your session limit · resets 3:45pm" });
  process.exit(1);
}
if (Number(process.env.FAKE_WARN_AT) === n) out({ type: "rate_limit_event", rate_limit_info: { status: "allowed_warning", utilization: 0.9, rateLimitType: "five_hour" } });
if (!prompt.includes("Environment notes") && !args.includes("--json-schema")) { out({ type: "result", is_error: true, result: "bad prompt" }); process.exit(1); }
if (args.includes("--json-schema")) {
  const labels = [...prompt.matchAll(/<reply label="(R\d+)">\n([^]*?)\n<\/reply>/g)];
  const assertions = [...prompt.matchAll(/^- (.+)$/gm)].map((m) => m[1]).filter((a) => !a.startsWith("Use the"));
  const replies = labels.map(([, label, text]) => {
    const good = text.includes("with skill") || Boolean(process.env.FAKE_STRONG);
    return {
      label, verdict: good ? "changes_requested" : "approve",
      findings: good ? [{ summary: "the bug", matches: "K1", label: "golden", blocking: true }] : [{ summary: "style", matches: null, label: "invalid", blocking: false }],
      assertions: assertions.map((a, i) => ({ text: a, passed: good || i > 0 })),
      usefulness: good ? 5 : 3,
    };
  });
  out({ type: "result", is_error: false, result: "", structured_output: { known_issues: [{ id: "K1", summary: "the bug", status: "confirmed" }], replies } });
} else {
  const used = prompt.includes("Use the reviewing-things skill") && skills.includes("reviewing-things");
  if (used) out({ type: "assistant", message: { content: [{ type: "tool_use", name: "Skill", input: { skill: "reviewing-things" } }] } });
  out({ type: "result", is_error: false, result: used ? "Verdict: Changes requested (with skill)" : "Looks fine", total_cost_usd: 0.5, num_turns: 4, permission_denials: denials, modelUsage: { m: { inputTokens: 1000, outputTokens: 200 } } });
}
`;

function setup(): { root: string; workspace: string; fake: string; state: string } {
  const root = makeRepo();
  addSkill(root, "reviewing-things", { evals: EVALS });
  const workspace = mkdtempSync(join(tmpdir(), "eval-ws-"));
  for (const c of ["case-a", "case-b", "case-c"]) {
    mkdirSync(join(workspace, c, "repo"), { recursive: true });
    writeFileSync(join(workspace, c, "repo", "file.txt"), c);
  }
  const fake = join(root, "fake-claude.mjs");
  writeFileSync(fake, FAKE);
  return { root, workspace, fake, state: join(root, "calls.txt") };
}

function evals(s: ReturnType<typeof setup>, extra: string[], env: Record<string, string> = {}): ReturnType<typeof node> {
  return node(["tools/run-evals.ts", "reviewing-things", "--root", s.root, "--workspace", s.workspace, "--runs", "1", "--claude", process.execPath, "--claude-arg", s.fake, ...extra], { env: { FAKE_STATE: s.state, ...env } });
}

const iteration = (root: string): string => join(root, "reviewing-things-workspace", "iteration-1");
const calls = (s: ReturnType<typeof setup>): number => Number(readFileSync(s.state, "utf8"));

test("evals: the plan covers each case, config and run once; case folders come from the prompt", () => {
  const plan = planRuns(EVALS.evals, 2, [1]);
  assert.equal(plan.length, 4);
  assert.deepEqual(new Set(plan.map((p) => `${p.config}-${p.run}`)), new Set(["with_skill-1", "without_skill-1", "with_skill-2", "without_skill-2"]));
  assert.equal(caseDirOf("look at WORKSPACE/mit-zip/repo now"), "mit-zip");
  assert.equal(caseDirOf("no workspace here"), undefined);
  assert.equal(repoPathOf("last commit in WORKSPACE/grafana-webassets/repo. Review it"), "grafana-webassets/repo");
  assert.equal(repoPathOf("Repo at WORKSPACE/keycloak-group-npe/repo, last commit."), "keycloak-group-npe/repo");
  assert.equal(repoPathOf("the last commit in WORKSPACE/a-case/repo? It is a PR"), "a-case/repo");
  assert.deepEqual(shuffle([1, 2, 3, 4, 5], 7), shuffle([1, 2, 3, 4, 5], 7), "the blind order can be repeated");
});

test("evals: a limit rejection, a 429 or a limit message stops the run; warnings carry utilization", () => {
  const rejected = summarizeEvalStream([JSON.stringify({ type: "rate_limit_event", rate_limit_info: { status: "rejected", resetsAt: 5 } })]);
  assert.equal(rejected.limitHit, true);
  assert.equal(rejected.resetsAt, 5);
  assert.equal(summarizeEvalStream([JSON.stringify({ type: "result", is_error: true, api_error_status: 429, result: "x" })]).limitHit, true);
  assert.equal(summarizeEvalStream([JSON.stringify({ type: "result", is_error: true, result: "You've hit your weekly limit · resets Mon" })]).limitHit, true);
  assert.equal(summarizeEvalStream([JSON.stringify({ type: "result", is_error: false, result: "the usage limit of this API is fine" })]).limitHit, false, "only errors count");
  assert.equal(summarizeEvalStream([JSON.stringify({ type: "rate_limit_event", rate_limit_info: { status: "allowed_warning", utilization: 85 } })]).utilization, 0.85);
});

test("evals CLI: reviews run in isolated copies, with and without the skill, and are not run twice", () => {
  const s = setup();
  const first = evals(s, ["--stage", "review", "--only", "1"], { FAKE_PERSONAL_SKILLS: "reviewing-patches" });
  assert.equal(first.status, 0, first.stdout + first.stderr);
  const runs = join(iteration(s.root), "runs", "1");
  assert.deepEqual(readdirSync(runs).sort(), ["with_skill-1.json", "without_skill-1.json"]);
  const withSkill = JSON.parse(readFileSync(join(runs, "with_skill-1.json"), "utf8")) as { reply: string; skill_used: boolean; tokens: number };
  assert.equal(withSkill.skill_used, true);
  assert.match(withSkill.reply, /with skill/);
  assert.equal(withSkill.tokens, 1200);
  assert.equal((JSON.parse(readFileSync(join(runs, "without_skill-1.json"), "utf8")) as { skill_used: boolean }).skill_used, false);
  assert.equal(calls(s), 2);
  assert.equal(evals(s, ["--stage", "review", "--only", "1"]).status, 0);
  assert.equal(calls(s), 2, "finished runs are skipped");
  assert.deepEqual(readdirSync(s.workspace).sort(), ["case-a", "case-b", "case-c"], "the workspace itself is never touched");
});

test("evals CLI: a usage limit pauses with exit 3, discards that run, and the next call resumes", () => {
  const s = setup();
  const paused = evals(s, ["--stage", "review"], { FAKE_LIMIT_AT: "3" });
  assert.equal(paused.status, 3, paused.stdout + paused.stderr);
  assert.match(paused.stdout, /usage limit reached/);
  const done = (): number => readdirSync(join(iteration(s.root), "runs")).flatMap((d) => readdirSync(join(iteration(s.root), "runs", d))).length;
  assert.equal(done(), 2);
  assert.equal(evals(s, ["--stage", "review"]).status, 0);
  assert.equal(done(), 6);
});

test("evals CLI: stops before the next run past --stop-at, and after --max-runs", () => {
  const s = setup();
  const warned = evals(s, ["--stage", "review", "--stop-at", "80"], { FAKE_WARN_AT: "2" });
  assert.equal(warned.status, 3, warned.stdout + warned.stderr);
  assert.match(warned.stdout, /90% of the five_hour window used/);
  assert.equal(warned.stdout.match(/⏸/g)?.length, 1, "the stop message is printed once");
  assert.match(warned.stdout, /~\$0\.50 \(this batch ~\$1\.00\)/, "each run shows its estimated cost and the batch total");
  assert.equal(calls(s), 2, "the warned run is kept, no new run starts");
  const capped = evals(s, ["--stage", "review", "--max-runs", "1"]);
  assert.equal(capped.status, 3);
  assert.equal(calls(s), 3);
});

test("evals CLI: an iteration keeps its options; changing one needs a new iteration", () => {
  const s = setup();
  assert.equal(evals(s, ["--stage", "review", "--only", "1"]).status, 0);
  const changed = evals(s, ["--stage", "review", "--only", "2", "--model", "other"]);
  assert.equal(changed.status, 2);
  assert.match(changed.stderr, /started with model=opus/);
});

test("evals CLI: grading is blind and the report records with benchmark:record", () => {
  const s = setup();
  const all = evals(s, ["--stage", "all"]);
  assert.equal(all.status, 0, all.stdout + all.stderr);
  assert.match(all.stdout, /Record it: npm run benchmark:record/);
  const grade = JSON.parse(readFileSync(join(iteration(s.root), "grades", "1.json"), "utf8")) as { mapping: Record<string, { config: string }> };
  assert.deepEqual(Object.keys(grade.mapping).sort(), ["R1", "R2"]);
  const report = JSON.parse(readFileSync(join(iteration(s.root), "benchmark.json"), "utf8")) as Parameters<typeof toCommitted>[0] & { details: { with_skill: { precision: number }; without_skill: { precision: number } } };
  assert.equal(report.run_summary.with_skill.pass_rate.mean, 1);
  assert.ok(report.run_summary.delta.pass_rate > 0);
  assert.equal(report.details.with_skill.precision, 1);
  assert.equal(report.details.without_skill.precision, 0);
  assert.doesNotThrow(() => toCommitted(report, { date: "2026-12-21", skill_version: "0.1.0", model: "m", runs_per_eval: 1, eval_count: 3 }));
  assert.ok(existsSync(join(iteration(s.root), "summary.md")));
});

test("evals: scores ignore rejected known issues and count blocking false findings", () => {
  const scored = scoreGrade(1, {
    known_issues: [{ id: "K1", summary: "a", status: "confirmed" }, { id: "K2", summary: "b", status: "rejected" }],
    replies: [{ label: "R1", verdict: "changes_requested", usefulness: 4, assertions: [{ text: "x", passed: true }, { text: "y", passed: false }], findings: [
      { summary: "a", matches: "K1", label: "golden", blocking: true },
      { summary: "b", matches: "K2", label: "golden", blocking: true },
      { summary: "c", matches: null, label: "invalid", blocking: true },
    ] }],
  }, { R1: { config: "with_skill", run: 1, skill_used: true } });
  assert.equal(scored[0]?.recallHit, 1);
  assert.equal(scored[0]?.recallOf, 1);
  assert.equal(scored[0]?.blockingInvalid, 1);
  assert.equal(buildReport(scored).run_summary.with_skill.pass_rate.mean, 0.5);
});

test("evals CLI: a run whose reads were refused stops everything and saves nothing", () => {
  const s = setup();
  const refused = evals(s, ["--stage", "review"], { FAKE_DENY_READ: "1" });
  assert.equal(refused.status, 1, refused.stdout + refused.stderr);
  assert.match(refused.stderr, /refused 1 read\(s\): Read .*Not counted; the reply is kept in/);
  assert.equal(calls(s), 1, "stops at the first run");
  assert.equal(existsSync(join(iteration(s.root), "runs")), false);
  const kept = readdirSync(join(iteration(s.root), "rejected", "1"));
  assert.equal(kept.length, 1, "the rejected reply is kept for diagnosis");
});

test("evals: expected denials (pip, network) are not setup problems; refused git and replies about refusals are", () => {
  const base = summarizeEvalStream([]);
  assert.equal(setupProblem({ ...base, denials: [{ tool: "Bash", input: "pip install requests" }, { tool: "WebFetch", input: "" }] }), undefined);
  assert.equal(setupProblem({ ...base, denials: [{ tool: "Bash", input: "cd x && git show HEAD" }] }), undefined, "one refused command is worked around");
  const git = { tool: "Bash", input: "git show HEAD" };
  assert.match(setupProblem({ ...base, denials: [git, git, git] }) ?? "", /refused 3 read/);
  assert.match(setupProblem({ ...base, denials: [{ tool: "Grep", input: "x" }] }) ?? "", /refused 1 read/);
  assert.match(setupProblem({ ...base, text: 'This session is in "don\'t ask" mode, and it blocked every tool.' }) ?? "", /reply says/);
  assert.match(setupProblem({ ...base, text: "I couldn't review this change: the session denied every way of reading the repository." }) ?? "", /reply says/);
  assert.equal(setupProblem({ ...base, text: "Verdict: Changes requested. I couldn't run the tests here: python was blocked, so this is reasoned." }), undefined, "one blocked command in a full review");
  assert.equal(setupProblem({ ...base, text: "Team admins are refused because the role check uses &&: you_do_not_have_permission." }), undefined, "a finding about permissions is not a refusal");
  assert.equal(setupProblem({ ...base, text: "Verdict: Changes requested. I couldn't run the tests here." }), undefined);
  assert.deepEqual(summarizeEvalStream([JSON.stringify({ type: "result", is_error: false, result: "x", permission_denials: [{ tool_name: "Grep", tool_input: { pattern: "foo" } }] })]).denials, [{ tool: "Grep", input: "foo" }]);
});

test("evals CLI: one refused command is kept as a warning, not a setup failure", () => {
  const s = setup();
  const r = evals(s, ["--stage", "review", "--only", "1"], { FAKE_DENY_ONE_GIT: "1" });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /\(1 refused command\(s\)\)/);
  const saved = JSON.parse(readFileSync(join(iteration(s.root), "runs", "1", "with_skill-1.json"), "utf8")) as { denials: unknown[] };
  assert.equal(saved.denials.length, 1);
});

test("evals: a case run three times weighs as much as a case run once", () => {
  const row = (evalId: number, run: number, passed: number, invalid: number) => ({ evalId, config: "with_skill" as const, run, passed, total: 2, findings: 2, invalid, blockingInvalid: 0, recallHit: 1, recallOf: 1, verdict: "approve", usefulness: 4, skillUsed: true });
  const r = buildReport([row(1, 1, 2, 0), row(1, 2, 2, 0), row(1, 3, 2, 0), row(2, 1, 0, 2)]);
  assert.equal(r.run_summary.with_skill.pass_rate.mean, 0.5);
  assert.equal(r.run_summary.with_skill.precision, 0.5);
});

test("evals CLI: later batches keep the exact model of the first, with another number of runs", () => {
  const s = setup();
  const log = join(s.root, "args.log");
  assert.equal(evals(s, ["--only", "1", "--runs", "3"]).status, 0);
  const second = evals(s, ["--only", "2,3"], { FAKE_LOG: log });
  assert.equal(second.status, 0, second.stdout + second.stderr);
  assert.match(second.stdout, /model: fake-model/);
  for (const line of readFileSync(log, "utf8").trim().split("\n")) {
    const args = JSON.parse(line) as string[];
    assert.equal(args[args.indexOf("--model") + 1], "fake-model");
  }
  const report = JSON.parse(readFileSync(join(iteration(s.root), "benchmark.json"), "utf8")) as { measured: Record<string, unknown> };
  assert.deepEqual(report.measured, { skill_version: "0.1.0", model: "fake-model", agent_version: "9.9.9", effort: "default", runs_per_eval: 1 });
  const moved = evals(s, ["--runs", "2"], { FAKE_MODEL: "next-model" });
  assert.equal(moved.status, 1);
  assert.match(moved.stderr, /answered with next-model, not fake-model/);
});

test("evals CLI: an iteration started before this version, with runs in its manifest, resumes", () => {
  const s = setup();
  writeJson(s.root, "reviewing-things-workspace/iteration-1/iteration.json", { skill: "reviewing-things", skill_version: "0.1.0", model: "opus", runs: 3, allow_exec: false });
  const r = evals(s, ["--only", "1"]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test("evals CLI: runs added after grading are graded too", () => {
  const s = setup();
  assert.equal(evals(s, ["--only", "1"]).status, 0);
  assert.equal(evals(s, ["--only", "1", "--runs", "2"]).status, 0);
  const grade = JSON.parse(readFileSync(join(iteration(s.root), "grades", "1.json"), "utf8")) as { mapping: object };
  assert.equal(Object.keys(grade.mapping).length, 4);
});

test("evals: the control needs both the pass rate and the precision to call a skill outgrown", () => {
  const recorded = { with_skill: { pass_rate: { mean: 0.98 }, precision: 0.9 }, baseline: { pass_rate: { mean: 0.8 }, precision: 0.7 } };
  const verdict = (mean: number, precision?: number) => controlVerdict({ pass_rate: { mean }, precision }, recorded, 0.05).verdict;
  assert.equal(verdict(0.93, 0.85), "outgrown", "within the margin");
  assert.equal(verdict(1, 0.7), "unclear", "still noisy");
  assert.equal(verdict(1), "unclear", "precision not measured");
  assert.equal(verdict(0.9, 0.9), "unclear");
  assert.equal(verdict(0.82, 0.9), "gap");
});

test("evals CLI: the control runs only without the skill, needs an exact model and compares with the record", () => {
  const s = setup();
  assert.equal(evals(s, ["--baseline-only"]).status, 2, "an alias is refused");
  assert.equal(evals(s, []).status, 0);
  const recordedNow = node(["tools/record-benchmark.ts", "reviewing-things", join(iteration(s.root), "benchmark.json"), "--root", s.root]);
  assert.equal(recordedNow.status, 0, recordedNow.stderr);
  const before = calls(s);
  const partial = evals(s, ["--baseline-only", "--model", "test-9", "--only", "1"], { FAKE_MODEL: "test-9" });
  assert.match(partial.stdout, /1\/3 evals graded: no verdict/);
  const weak = evals(s, ["--baseline-only", "--model", "test-9"], { FAKE_MODEL: "test-9" });
  assert.equal(weak.status, 0, weak.stdout + weak.stderr);
  assert.match(weak.stdout, /gap: /);
  assert.equal(calls(s) - before, 6, "one run and one grading per case");
  const strong = evals(s, ["--baseline-only", "--model", "test-10"], { FAKE_MODEL: "test-10", FAKE_STRONG: "1" });
  assert.match(strong.stdout, /outgrown: /);
  assert.equal(evals(s, ["--baseline-only", "--model", "test-11"], { FAKE_MODEL: "other-1" }).status, 1, "another model answered");
});

test("benchmark:record refuses a partial benchmark and a model that contradicts the runs", () => {
  const s = setup();
  assert.equal(evals(s, ["--only", "1"]).status, 0);
  const record = (...extra: string[]) => node(["tools/record-benchmark.ts", "reviewing-things", join(iteration(s.root), "benchmark.json"), "--root", s.root, ...extra]);
  assert.match(record().stderr, /only 1 of 3 evals/);
  assert.match(record("--model", "other").stderr, /contradicts the runs/);
});

test("evals: a message sent after the review does not replace it", () => {
  const result = (text: string, turns: number) => JSON.stringify({ type: "result", is_error: false, result: text, num_turns: turns, total_cost_usd: turns });
  const s = summarizeEvalStream([result("**Verdict: Changes requested**", 9), result("A background search stopped. The review stands.", 1)]);
  assert.equal(s.text, "**Verdict: Changes requested**\n\nA background search stopped. The review stands.");
  assert.equal(s.turns, 10);
  assert.equal(s.costUsd, 1, "the cost is already cumulative");
});

test("evals: the files missing from a partial clone are downloaded in one go", () => {
  const origin = mkdtempSync(join(tmpdir(), "eval-origin-"));
  git(origin, ["init", "-q"]);
  git(origin, ["config", "uploadpack.allowFilter", "true"]);
  git(origin, ["config", "uploadpack.allowAnySHA1InWant", "true"]);
  const commit = (n: number): void => {
    mkdirSync(join(origin, `dir${n}`));
    writeFileSync(join(origin, `dir${n}`, "file.txt"), `content ${n}`);
    git(origin, ["add", "."]);
    git(origin, ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-q", "-m", `c${n}`]);
  };
  commit(1);
  commit(2);
  const clone = join(mkdtempSync(join(tmpdir(), "eval-clone-")), "repo");
  git(origin, ["clone", "-q", "--no-checkout", "--filter=blob:none", `file://${origin.startsWith("/") ? "" : "/"}${origin.replaceAll("\\", "/")}`, clone]);
  assert.equal(completeClone(clone), 2);
  assert.equal(completeClone(clone), 0);
  assert.equal(completeClone(join(clone, "..")), 0, "not a repository: nothing to do");
});

test("evals CLI: the raw events of every call are kept", () => {
  const s = setup();
  assert.equal(evals(s, ["--only", "1"]).status, 0);
  assert.equal(readdirSync(join(iteration(s.root), "streams")).length, 3);
});

test("evals CLI: one sentence replaces the skill, against the reviews already written with it", () => {
  const s = setup();
  assert.equal(evals(s, []).status, 0);
  const before = calls(s);
  const prompts = join(s.root, "prompts.log");
  const options = ["--iteration", "2", "--reuse-skill-runs", "1", "--note", "Check each finding."];
  const r = evals(s, options, { FAKE_PROMPTS: prompts });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(calls(s) - before, 6, "three reviews and three gradings, no new run with the skill");
  assert.match(r.stdout, /One sentence, no skill/);
  assert.doesNotMatch(r.stdout, /benchmark:record/);
  const sent = readFileSync(prompts, "utf8").trim().split("\n").map((l) => JSON.parse(l) as string);
  assert.equal(sent.length, 3);
  assert.ok(sent.every((p) => p.includes("please\n\nCheck each finding.\n\nEnvironment notes")));
  const dir = join(s.root, "reviewing-things-workspace", "iteration-2");
  const record = node(["tools/record-benchmark.ts", "reviewing-things", join(dir, "benchmark.json"), "--root", s.root]);
  assert.match(record.stderr, /replaced the skill with a sentence/);
  assert.equal(evals(s, ["--iteration", "2", "--note", "Another."]).status, 2, "one iteration, one sentence");
  assert.equal(evals(s, ["--iteration", "3", "--reuse-skill-runs", "9"]).status, 2);
  assert.equal(evals(s, ["--iteration", "4", "--reuse-skill-runs", "1", "--allow-exec"]).status, 2, "other options");
});

test("evals CLI: a case that was not built stops the run before Claude is called", () => {
  const s = setup();
  const r = evals(s, ["--workspace", mkdtempSync(join(tmpdir(), "eval-empty-"))]);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /does not exist\. Build this case first/);
  assert.equal(existsSync(s.state), false);
});
