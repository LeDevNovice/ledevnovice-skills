/**
 * Every rule documented in docs/authoring.md is enforced by something, and every
 * check is documented (ADR-0007). A rule without a check is a wish; a check
 * without a rule is a surprise.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { ALL_RULES } from "../tools/lib/rules/index.ts";
import { REPO_ROOT } from "./helpers.ts";

const read = (path: string): string => readFileSync(join(REPO_ROOT, path), "utf8");

function tableIds(markdown: string, prefix: string): string[] {
  const ids = [...markdown.matchAll(new RegExp(`^\\|\\s*(${prefix}-\\d{3})\\s*\\|`, "gm"))].map((m) => m[1] ?? "");
  return [...new Set(ids)].sort();
}

test("SPEC, SKL and REPO rules in docs/authoring.md match the checks exactly", () => {
  const doc = read("docs/authoring.md");
  const documented = ["SPEC", "SKL", "REPO"].flatMap((p) => tableIds(doc, p)).sort();
  const implemented = ALL_RULES.map((r) => r.id).sort();
  assert.deepEqual(documented, implemented);
});

test("rule IDs are unique", () => {
  const all = ALL_RULES.map((r) => r.id);
  assert.equal(new Set(all).size, all.length);
});

test("EXT rules in docs/authoring.md match the tools in tools/external.ts", () => {
  const documented = tableIds(read("docs/authoring.md"), "EXT");
  const implemented = [...read("tools/external.ts").matchAll(/rule: "(EXT-\d{3})"/g)].map((m) => m[1] ?? "").sort();
  assert.deepEqual(documented, implemented);
});

test("EXT rules run in CI", () => {
  const ci = read(".github/workflows/ci.yml");
  for (const tool of ["skills-ref", "skill-validator", "claude", "gh", "skillspector"]) {
    assert.match(ci, new RegExp(`--require [a-z,-]*\\b${tool}\\b`), tool);
  }
});

test("JUDGE items in docs/authoring.md are all in the pull request template", () => {
  const documented = tableIds(read("docs/authoring.md"), "JUDGE");
  const template = [...read(".github/pull_request_template.md").matchAll(/(JUDGE-\d{3})/g)].map((m) => m[1] ?? "");
  assert.ok(documented.length > 0);
  assert.deepEqual([...new Set(template)].sort(), documented);
});

test("every ADR cited in the docs exists", () => {
  const files = readdirSync(join(REPO_ROOT, "docs/adr"));
  const docs = ["docs/authoring.md", "AGENTS.md", "CONTRIBUTING.md", "docs/evaluating.md", "README.md"].map(read).join("\n");
  const cited = new Set([...docs.matchAll(/ADR-(\d{4})/g)].map((m) => m[1] ?? ""));
  assert.ok(cited.size > 0);
  for (const number of cited) {
    assert.ok(files.some((f) => f.startsWith(`${number}-`)), `ADR-${number} is cited but missing from docs/adr/`);
  }
});

test("required status checks in the ruleset are the CI job names", () => {
  const ruleset = JSON.parse(read(".github/rulesets/protect-main.json")) as { rules: { type: string; parameters?: { required_status_checks?: { context: string }[] } }[] };
  const contexts = ruleset.rules.find((r) => r.type === "required_status_checks")?.parameters?.required_status_checks?.map((c) => c.context).sort();
  const jobs = [...read(".github/workflows/ci.yml").matchAll(/^ {4}name: (.+)$/gm)].map((m) => m[1]?.trim() ?? "").sort();
  assert.deepEqual(contexts, jobs);
});

test("the git hooks run the checker and are executable", () => {
  assert.match(read(".githooks/pre-commit"), /node tools\/check\.ts/);
  for (const hook of ["pre-commit", "commit-msg"]) {
    if (process.platform !== "win32") {
      assert.ok((statSync(join(REPO_ROOT, ".githooks", hook)).mode & 0o111) !== 0, `${hook} is not executable`);
      continue;
    }
    // Windows files carry no exec bit: what matters is the mode git records,
    // which Linux and macOS clones get. Untracked yet: nothing to check.
    let staged = "";
    try {
      staged = execFileSync("git", ["ls-files", "-s", `.githooks/${hook}`], { cwd: REPO_ROOT, encoding: "utf8" });
    } catch {
      continue;
    }
    if (staged) assert.match(staged, /^100755 /, `${hook} is recorded without the exec bit: git update-index --chmod=+x .githooks/${hook}`);
  }
});
