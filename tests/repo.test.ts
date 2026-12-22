import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { jaccard } from "../tools/lib/rules/repo.ts";
import { addSkill, check, errorIds, frontmatterFor, ids, linkDirectory, makeRepo, readJsonFile, REPO_ROOT, writeFile, writeJson } from "./helpers.ts";

type Marketplace = { name: string; plugins: Record<string, unknown>[] };

function editMarketplace(root: string, edit: (m: Marketplace) => void): void {
  const marketplace = readJsonFile<Marketplace>(root, ".claude-plugin/marketplace.json");
  edit(marketplace);
  writeJson(root, ".claude-plugin/marketplace.json", marketplace);
}

test("an empty repository passes", () => {
  assert.deepEqual(check(makeRepo()), []);
});

test("this repository passes its own rules", () => {
  assert.deepEqual(check(REPO_ROOT), []);
});

test("REPO-001: SKILL.md at the root or in template/", () => {
  const root = makeRepo();
  writeFile(root, "SKILL.md", "---\nname: x\n---\n");
  writeFile(root, "template/SKILL.md", "---\nname: x\n---\n");
  assert.equal(check(root).filter((f) => f.rule === "REPO-001").length, 2);
});

test("REPO-001: eval workspaces and node_modules are ignored", () => {
  const root = makeRepo();
  writeFile(root, "reviewing-patches-workspace/iteration-1/skill-snapshot/SKILL.md", "x");
  writeFile(root, "node_modules/pkg/SKILL.md", "x");
  assert.deepEqual(check(root), []);
});

test("REPO-002: categories, files and symlinks in skills/", () => {
  const root = makeRepo();
  writeFile(root, "skills/engineering/reviewing-patches/SKILL.md", frontmatterFor("reviewing-patches"));
  writeFile(root, "skills/notes.md", "x");
  mkdirSync(join(root, "elsewhere"));
  linkDirectory(join(root, "elsewhere"), join(root, "skills", "linked"));
  const findings = check(root).filter((f) => f.rule === "REPO-002");
  assert.equal(findings.length, 3);
});

test("REPO-003: reserved or official-looking marketplace names", () => {
  for (const name of ["agent-skills", "my-claude-skills"]) {
    const root = makeRepo();
    editMarketplace(root, (m) => { m.name = name; });
    assert.deepEqual(errorIds(check(root)), ["REPO-003"], name);
  }
});

test("REPO-003: external plugins must be pinned to a full commit sha", () => {
  const root = makeRepo();
  editMarketplace(root, (m) => {
    m.plugins.push({ name: "upstream", description: "Upstream skills", source: { source: "github", repo: "owner/repo" } });
  });
  assert.deepEqual(errorIds(check(root)), ["REPO-003"]);
  editMarketplace(root, (m) => {
    m.plugins[0] = { name: "upstream", description: "Upstream skills", source: { source: "github", repo: "owner/repo", sha: "abc123" } };
  });
  assert.deepEqual(errorIds(check(root)), ["REPO-003"]);
  editMarketplace(root, (m) => {
    m.plugins[0] = { name: "upstream", description: "Upstream skills", source: { source: "github", repo: "owner/repo", sha: "a".repeat(40) } };
  });
  assert.deepEqual(errorIds(check(root)), []);
});

test("REPO-003: missing or invalid marketplace file", () => {
  const root = makeRepo();
  writeFile(root, ".claude-plugin/marketplace.json", "{");
  assert.deepEqual(errorIds(check(root)), ["REPO-003"]);
});

test("REPO-004: skill in no bundle, unknown path, empty bundle, duplicate names", () => {
  let root = makeRepo();
  addSkill(root, "reviewing-patches", { bundle: false });
  assert.deepEqual(errorIds(check(root)), ["REPO-004"]);

  root = makeRepo();
  editMarketplace(root, (m) => {
    m.plugins.push({ name: "core", description: "Core", source: "./", strict: false, skills: ["./skills/reviewing-ghosts"] });
  });
  assert.deepEqual(errorIds(check(root)), ["REPO-004"]);

  root = makeRepo();
  editMarketplace(root, (m) => {
    m.plugins.push({ name: "core", description: "Core", source: "./", strict: false, skills: [] });
  });
  assert.deepEqual(errorIds(check(root)), ["REPO-004"]);

  root = makeRepo();
  addSkill(root, "reviewing-patches");
  editMarketplace(root, (m) => {
    m.plugins.push({ name: "core", description: "Again", source: "./", strict: false, skills: ["./skills/reviewing-patches"] });
  });
  assert.deepEqual(errorIds(check(root)), ["REPO-004"]);
});

test("REPO-004: one skill may sit in several bundles", () => {
  const root = makeRepo();
  addSkill(root, "reviewing-patches", { bundle: "core" });
  editMarketplace(root, (m) => {
    m.plugins.push({ name: "review", description: "Review", source: "./", strict: false, skills: ["./skills/reviewing-patches"] });
  });
  assert.deepEqual(check(root), []);
});

test("REPO-005: description budget is a warning", () => {
  const root = makeRepo();
  const long = `${"Analyses a distinct topic in depth. ".repeat(25)}Use when needed.`;
  for (let i = 0; i < 10; i += 1) {
    const name = `checking-topic${i}`;
    addSkill(root, name, { frontmatter: frontmatterFor(name, { description: `${long} Topic ${"abcdefghij"[i]}.` }) });
  }
  const findings = check(root);
  assert.deepEqual(errorIds(findings), []);
  assert.ok(ids(findings).includes("REPO-005"));
});

test("REPO-006: overlapping descriptions warn, distinct ones do not", () => {
  const root = makeRepo();
  addSkill(root, "reviewing-patches", { frontmatter: frontmatterFor("reviewing-patches", { description: "Reviews code patches and diffs like a senior engineer. Use when a patch or diff needs review." }) });
  addSkill(root, "reviewing-diffs", { frontmatter: frontmatterFor("reviewing-diffs", { description: "Reviews code diffs and patches like a senior engineer. Use when a diff or patch needs review." }) });
  addSkill(root, "drafting-specs", { frontmatter: frontmatterFor("drafting-specs", { description: "Drafts product and technical specifications from notes. Use when the user brings a brief." }) });
  const warnings = check(root).filter((f) => f.rule === "REPO-006");
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0]?.severity, "warning");
  assert.ok(jaccard("a b c", "x y z") === 0);
});

test("REPO-007: a hand-edited or stale catalog fails", () => {
  const root = makeRepo();
  addSkill(root, "reviewing-patches");
  writeFile(root, "skills/reviewing-patches/SKILL.md", `${frontmatterFor("reviewing-patches", { version: "0.2.0" })}\n# x\n`);
  assert.deepEqual(errorIds(check(root)), ["REPO-007"]);
  writeFile(root, "README.md", "# no markers\n");
  assert.deepEqual(errorIds(check(root)), ["REPO-007"]);
});
