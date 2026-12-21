import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CATALOG_END, CATALOG_START, renderCatalog, updateReadme } from "../tools/lib/catalog.ts";
import { loadRepo } from "../tools/lib/skill.ts";
import { toCommitted } from "../tools/record-benchmark.ts";
import { addSkill, benchmark, check, errorIds, frontmatterFor, makeRepo, node, readJsonFile, refreshCatalog, writeJson } from "./helpers.ts";

const NAME = "reviewing-patches";

// ---------- catalog ----------

test("catalog: empty repository renders a hint", () => {
  const block = renderCatalog(loadRepo(makeRepo()));
  assert.ok(block.startsWith(CATALOG_START) && block.endsWith(CATALOG_END));
  assert.match(block, /No skills yet/);
});

test("catalog: rows are sorted and show the measured gain", () => {
  const root = makeRepo();
  addSkill(root, "testing-zeta");
  addSkill(root, NAME, { frontmatter: frontmatterFor(NAME, { description: "Reviews patches | diffs. Use when asked. More text." }) });
  writeJson(root, `skills/${NAME}/evals/benchmark.json`, benchmark("0.1.0", 0.234));
  const block = renderCatalog(loadRepo(root));
  const rows = block.split("\n").filter((l) => l.startsWith("| [`"));
  assert.equal(rows.length, 2);
  assert.match(rows[0] ?? "", /reviewing-patches.*\+23\.4 pts.*Reviews patches \\\| diffs\./);
  assert.match(rows[1] ?? "", /testing-zeta.*not measured/);
});

test("catalog: README without markers is refused", () => {
  assert.equal(updateReadme("# nothing", loadRepo(makeRepo())), undefined);
});

test("catalog CLI: --check fails on a stale README, then passes after regeneration", () => {
  const root = makeRepo();
  addSkill(root, NAME);
  writeFileSync(join(root, "README.md"), readFileSync(join(root, "README.md"), "utf8").replace("experimental", "stable"));
  assert.equal(node(["tools/catalog.ts", "--check", "--root", root]).status, 1);
  assert.equal(node(["tools/catalog.ts", "--root", root]).status, 0);
  assert.equal(node(["tools/catalog.ts", "--check", "--root", root]).status, 0);
});

// ---------- check CLI ----------

test("check CLI: exit codes 0, 1, 2 and strict warnings", () => {
  const root = makeRepo();
  assert.equal(node(["tools/check.ts", "--root", root]).status, 0);
  assert.equal(node(["tools/check.ts", "--root", root, "--format", "xml"]).status, 2);
  assert.equal(node(["tools/check.ts", "--root", root, "--skill", "missing-skill"]).status, 2);
  addSkill(root, "reviewing-diffs", { frontmatter: frontmatterFor("reviewing-diffs", { description: "Reviews code diffs and patches like a senior engineer. Use when a diff or patch needs review." }) });
  addSkill(root, NAME, { frontmatter: frontmatterFor(NAME, { description: "Reviews code patches and diffs like a senior engineer. Use when a patch or diff needs review." }) });
  assert.equal(node(["tools/check.ts", "--root", root]).status, 0, "warnings alone pass");
  assert.equal(node(["tools/check.ts", "--root", root, "--strict"]).status, 1, "strict fails on warnings");
  const gh = node(["tools/check.ts", "--root", root, "--format", "github"]);
  assert.match(gh.stdout, /^::warning title=REPO-006::/m);
  const json = node(["tools/check.ts", "--root", root, "--format", "json"]);
  assert.equal((JSON.parse(json.stdout) as unknown[]).length, 1);
});

// ---------- new-skill ----------

test("new-skill: scaffolds a skill that only lacks its content", () => {
  const root = makeRepo();
  const result = node(["tools/new-skill.ts", NAME, "--root", root, "--category", "code-quality-review", "--bundle", "code-craft", "--bundle-description", "Code review skills"]);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(readdirSync(join(root, "skills", NAME)).sort(), ["SKILL.md", "evals"]);
  const marketplace = readJsonFile<{ plugins: { name: string; skills: string[] }[] }>(root, ".claude-plugin/marketplace.json");
  assert.deepEqual(marketplace.plugins.map((p) => [p.name, p.skills]), [["code-craft", [`./skills/${NAME}`]]]);
  assert.deepEqual(errorIds(check(root)), ["SKL-012"], "only the placeholders remain");
});

test("new-skill: once the placeholders are filled, every rule passes", () => {
  const root = makeRepo();
  const description = "Reviews a .patch or .diff like a senior reviewer. Use when the user attaches a patch or asks for a review.";
  node(["tools/new-skill.ts", NAME, "--root", root, "--category", "code-quality-review", "--bundle", "code-craft", "--bundle-description", "Code review skills", "--description", description]);
  const skillMd = join(root, "skills", NAME, "SKILL.md");
  writeFileSync(skillMd, readFileSync(skillMd, "utf8").replace(/TODO: /g, ""));
  writeJson(root, `skills/${NAME}/evals/evals.json`, { skill_name: NAME, evals: [1, 2, 3].map((id) => ({ id, prompt: `p${id}`, expected_output: `o${id}` })) });
  refreshCatalog(root);
  assert.deepEqual(check(root), []);
});

test("new-skill: adds to an existing bundle", () => {
  const root = makeRepo();
  node(["tools/new-skill.ts", NAME, "--root", root, "--category", "code-quality-review", "--bundle", "code-craft", "--bundle-description", "Code"]);
  const result = node(["tools/new-skill.ts", "reviewing-diffs", "--root", root, "--category", "code-quality-review", "--bundle", "code-craft"]);
  assert.equal(result.status, 0, result.stderr);
  const marketplace = readJsonFile<{ plugins: { skills: string[] }[] }>(root, ".claude-plugin/marketplace.json");
  assert.deepEqual(marketplace.plugins[0]?.skills, ["./skills/reviewing-diffs", `./skills/${NAME}`]);
});

test("new-skill: refuses bad names, categories, bundles and duplicates", () => {
  const root = makeRepo();
  const base = ["--root", root, "--category", "code-quality-review", "--bundle", "core", "--bundle-description", "Core"];
  for (const bad of ["patch-reviewer", "Reviewing", "parsing-claude-logs", "ring-tools"]) {
    assert.equal(node(["tools/new-skill.ts", bad, ...base]).status, 2, bad);
  }
  assert.equal(node(["tools/new-skill.ts", NAME, "--root", root, "--category", "misc", "--bundle", "core", "--bundle-description", "Core"]).status, 2);
  assert.equal(node(["tools/new-skill.ts", NAME, "--root", root, "--category", "code-quality-review", "--bundle", "core"]).status, 2, "new bundle needs a description");
  assert.equal(node(["tools/new-skill.ts", NAME, ...base]).status, 0);
  assert.equal(node(["tools/new-skill.ts", NAME, ...base]).status, 2, "already exists");
  assert.equal(existsSync(join(root, "skills", "patch-reviewer")), false);
});

// ---------- record-benchmark ----------

const workspace = {
  run_summary: {
    with_skill: { pass_rate: { mean: 0.83, stddev: 0.06 }, time_seconds: { mean: 45, stddev: 12 }, tokens: { mean: 3800, stddev: 400 } },
    without_skill: { pass_rate: { mean: 0.33, stddev: 0.1 }, time_seconds: { mean: 32, stddev: 8 }, tokens: { mean: 2100, stddev: 300 } },
    delta: { pass_rate: 0.5, time_seconds: 13, tokens: 1700 },
  },
};

test("record-benchmark: converts the agentskills.io workspace format", () => {
  const committed = toCommitted(workspace, { date: "2026-12-21" }) as { recorded: { baseline: string }; run_summary: { baseline: unknown } };
  assert.equal(committed.recorded.baseline, "without_skill");
  assert.deepEqual(committed.run_summary.baseline, workspace.run_summary.without_skill);
});

test("record-benchmark: refuses a delta that does not match its configurations", () => {
  assert.throws(() => toCommitted({ run_summary: { ...workspace.run_summary, delta: { pass_rate: 0.9 } } }, {}), /does not match/);
});

test("record-benchmark CLI: writes a benchmark that makes a skill stable", () => {
  const root = makeRepo();
  addSkill(root, NAME, { frontmatter: frontmatterFor(NAME, { status: "stable", version: "1.0.0" }) });
  writeJson(root, `skills/${NAME}/evals/train_queries.json`, Array.from({ length: 12 }, (_, i) => ({ query: `t${i}`, should_trigger: i % 2 === 0 })));
  writeJson(root, `skills/${NAME}/evals/validation_queries.json`, Array.from({ length: 8 }, (_, i) => ({ query: `v${i}`, should_trigger: i % 2 === 0 })));
  writeJson(root, "ws.json", workspace);
  assert.equal(node(["tools/record-benchmark.ts", NAME, join(root, "ws.json"), "--root", root, "--runs", "3"]).status, 2, "--model is required");
  const result = node(["tools/record-benchmark.ts", NAME, join(root, "ws.json"), "--root", root, "--model", "test-model", "--runs", "3", "--date", "2026-12-21"]);
  assert.equal(result.status, 0, result.stderr);
  refreshCatalog(root);
  assert.deepEqual(check(root), []);
  assert.equal(readJsonFile<{ recorded: { skill_version: string } }>(root, `skills/${NAME}/evals/benchmark.json`).recorded.skill_version, "1.0.0");
});

// ---------- external ----------

test("external: unknown tool names are a usage error; missing optional tools are skipped", () => {
  const root = makeRepo();
  assert.equal(node(["tools/external.ts", "--root", root, "--only", "nope"]).status, 2);
  const missing = node(["tools/external.ts", "--root", root, "--only", "skills-ref"], { env: { PATH: "/nonexistent" } });
  assert.equal(missing.status, 0);
  assert.match(missing.stdout, /not installed, skipped/);
  const required = node(["tools/external.ts", "--root", root, "--only", "skills-ref", "--require", "skills-ref"], { env: { PATH: "/nonexistent" } });
  assert.equal(required.status, 1);
});
