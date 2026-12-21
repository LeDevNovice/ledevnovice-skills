import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { claudeCodeAgent } from "../tools/lib/agents.ts";
import { loadRepo } from "../tools/lib/skill.ts";
import { findShadowing, passes, rate, scoreBySkill, skillsInvokedFromStream, summarizeStream, type CaseResult } from "../tools/lib/triggers.ts";
import { addSkill, makeRepo, node, writeJson } from "./helpers.ts";

function result(owner: string, should: boolean, invoked: Record<string, number>, split: "train" | "validation" = "train"): CaseResult {
  return { owner, split, query: `${owner} ${should} ${JSON.stringify(invoked)}`, should_trigger: should, runs: 3, invoked };
}

test("rate and pass/fail follow the agentskills.io threshold", () => {
  const hit = result("a", true, { a: 2 });
  assert.equal(rate(hit, "a"), 2 / 3);
  assert.equal(passes(hit), true);
  assert.equal(passes(result("a", true, { a: 1 })), false);
  assert.equal(passes(result("a", false, { a: 1 })), true);
  assert.equal(passes(result("a", false, { a: 2 })), false);
});

test("scores are split by train and validation", () => {
  const scores = scoreBySkill([result("a", true, { a: 3 }), result("a", true, {}, "validation"), result("b", false, {})]);
  assert.deepEqual(scores.map((s) => [s.skill, s.train, s.validation, s.failures.length]), [
    ["a", { passed: 1, total: 1 }, { passed: 0, total: 1 }, 1],
    ["b", { passed: 1, total: 1 }, { passed: 0, total: 0 }, 0],
  ]);
});

test("shadowing: the owner misses and another skill takes the query", () => {
  const shadow = findShadowing([result("a", true, { b: 3 }), result("a", true, { a: 3, b: 3 }), result("a", false, { b: 3 })]);
  assert.deepEqual(shadow.map((s) => [s.expected, s.chosen, s.rate]), [["a", "b", 1]]);
});

test("stream parsing finds Skill tool calls and SKILL.md reads", () => {
  const lines = [
    JSON.stringify({ type: "system", subtype: "init" }),
    JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "hi" }, { type: "tool_use", name: "Skill", input: { skill: "reviewing-patches" } }] } }),
    JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Read", input: { file_path: "/tmp/p/.claude/skills/drafting-specs/SKILL.md" } }] } }),
    JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Skill", input: { skill: "plugin:checking-links" } }] } }),
    "not json",
  ];
  assert.deepEqual(skillsInvokedFromStream(lines).sort(), ["checking-links", "drafting-specs", "reviewing-patches"]);
});

test("trigger CLI with the fake agent: library mode reports shadowing and exits 1", () => {
  const root = makeRepo();
  addSkill(root, "reviewing-patches");
  addSkill(root, "reviewing-diffs");
  writeJson(root, "skills/reviewing-patches/evals/train_queries.json", [
    { query: "review my patch", should_trigger: true },
    { query: "write a commit message", should_trigger: false },
  ]);
  writeJson(root, "skills/reviewing-patches/evals/validation_queries.json", [{ query: "is this .patch safe", should_trigger: true }]);
  writeJson(root, "fixture.json", {
    "review my patch": ["reviewing-patches"],
    "is this .patch safe": ["reviewing-diffs"],
  });
  const fixture = join(root, "fixture.json");

  const single = node(["tools/triggers.ts", "skill", "reviewing-patches", "--split", "train", "--agent", "fake", "--fixture", fixture, "--root", root]);
  assert.equal(single.status, 0, single.stdout + single.stderr);
  assert.match(single.stdout, /train 2\/2, validation 0\/0/);

  const library = node(["tools/triggers.ts", "library", "--agent", "fake", "--fixture", fixture, "--root", root]);
  assert.equal(library.status, 1);
  assert.match(library.stdout, /expected reviewing-patches, reviewing-diffs took it/);
  const saved = readdirSync(join(root, "evals-workspace", "triggers"));
  assert.equal(saved.length, 2);
  const report = JSON.parse(readFileSync(join(root, "evals-workspace", "triggers", saved.find((f) => f.startsWith("library"))!), "utf8")) as { shadowing: unknown[] };
  assert.equal(report.shadowing.length, 1);
});

test("trigger CLI refuses bad options and skills without queries", () => {
  const root = makeRepo();
  addSkill(root, "reviewing-patches");
  assert.equal(node(["tools/triggers.ts", "skill", "reviewing-patches", "--agent", "fake", "--fixture", "x", "--root", root, "--runs", "0"]).status, 2);
  assert.equal(node(["tools/triggers.ts", "skill", "reviewing-patches", "--agent", "fake", "--root", root]).status, 2);
  assert.equal(node(["tools/triggers.ts", "nonsense", "--root", root]).status, 2);
  writeJson(root, "f.json", {});
  assert.equal(node(["tools/triggers.ts", "skill", "reviewing-patches", "--agent", "fake", "--fixture", join(root, "f.json"), "--root", root]).status, 2, "no trigger queries");
});

test("stream summary: init skills, errors and invocations", () => {
  const ok = summarizeStream([
    JSON.stringify({ type: "system", subtype: "init", skills: ["dataviz", "reviewing-patches"] }),
    JSON.stringify({ type: "result", subtype: "success", is_error: false }),
  ]);
  assert.deepEqual(ok, { invoked: [], loaded: ["dataviz", "reviewing-patches"], error: undefined });
  // Shape observed from Claude Code 2.1.353 when it is not signed in.
  const failed = summarizeStream([JSON.stringify({ type: "result", subtype: "success", is_error: true, terminal_reason: "api_error", result: "Authentication error" })]);
  assert.equal(failed.error, "Authentication error");
});

// The fake Claude Code is a Node script started with this Node binary, so the
// adapter is tested the same way on Linux, macOS and Windows.
function fakeClaude(root: string, body: string): ReturnType<typeof claudeCodeAgent> {
  const script = join(root, "fake-claude.mjs");
  writeFileSync(script, `const out = (o) => process.stdout.write(JSON.stringify(o) + "\\n");\n${body}\n`);
  return claudeCodeAgent(process.execPath, [script]);
}

test("claude adapter: a failing agent is an error, never a silent 'not triggered'", async () => {
  const root = makeRepo();
  addSkill(root, "reviewing-patches");
  const agent = fakeClaude(root, `out({ type: "result", is_error: true, result: "Authentication error" }); process.exitCode = 1;`);
  await assert.rejects(agent.invokedSkills("review my patch", loadRepo(root).skills), /Authentication error/);
});

test("claude adapter: skills that were not loaded make the run unmeasurable", async () => {
  const root = makeRepo();
  addSkill(root, "reviewing-patches");
  const agent = fakeClaude(root, `out({ type: "system", subtype: "init", skills: ["dataviz"] }); out({ type: "result", is_error: false });`);
  await assert.rejects(agent.invokedSkills("q", loadRepo(root).skills), /not loaded/);
});

test("claude adapter: reports the invoked skill and runs in an isolated project", async () => {
  const root = makeRepo();
  addSkill(root, "reviewing-patches");
  const agent = fakeClaude(root, `
import { existsSync, readdirSync } from "node:fs";
if (!existsSync(".claude/skills/reviewing-patches/SKILL.md")) process.exit(3);
if (readdirSync(process.env.CLAUDE_CONFIG_DIR).length > 0) process.exit(4);
out({ type: "system", subtype: "init", skills: ["reviewing-patches"] });
out({ type: "assistant", message: { content: [{ type: "tool_use", name: "Skill", input: { skill: "reviewing-patches" } }] } });
setTimeout(() => {}, 5000);`);
  const started = Date.now();
  assert.deepEqual(await agent.invokedSkills("review my patch", loadRepo(root).skills), ["reviewing-patches"]);
  assert.ok(Date.now() - started < 4000, "stops as soon as the skill is invoked");
});

test("claude adapter: temporary folders are removed once the agent has exited", async () => {
  const root = makeRepo();
  addSkill(root, "reviewing-patches");
  const record = join(root, "dirs.json").replaceAll("\\", "/");
  const agent = fakeClaude(root, `
import { writeFileSync } from "node:fs";
writeFileSync(${JSON.stringify(record)}, JSON.stringify([process.cwd(), process.env.CLAUDE_CONFIG_DIR]));
out({ type: "system", subtype: "init", skills: ["reviewing-patches"] });
out({ type: "assistant", message: { content: [{ type: "tool_use", name: "Skill", input: { skill: "reviewing-patches" } }] } });
setTimeout(() => {}, 5000);`);
  await agent.invokedSkills("review my patch", loadRepo(root).skills);
  const dirs = JSON.parse(readFileSync(record, "utf8")) as string[];
  const deadline = Date.now() + 5000;
  while (dirs.some((d) => existsSync(d)) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(dirs.filter((d) => existsSync(d)), [], "temporary project and config folders are gone");
});