import { test } from "node:test";
import assert from "node:assert/strict";
import { addSkill, check, errorIds, frontmatterFor, makeRepo, refreshCatalog, writeFile } from "./helpers.ts";

function only(name: string, frontmatter: string): string[] {
  const root = makeRepo();
  addSkill(root, name, { frontmatter });
  return errorIds(check(root));
}

test("a well-formed skill passes every rule", () => {
  const root = makeRepo();
  addSkill(root, "reviewing-patches");
  assert.deepEqual(check(root), []);
});

test("SPEC-001: SKILL.md without frontmatter", () => {
  const root = makeRepo();
  addSkill(root, "reviewing-patches");
  writeFile(root, "skills/reviewing-patches/SKILL.md", "# No frontmatter\n");
  refreshCatalog(root);
  assert.deepEqual(errorIds(check(root)), ["SPEC-001"]);
});

test("SPEC-001: frontmatter that is not valid YAML", () => {
  assert.deepEqual(only("reviewing-patches", "---\nname: [unclosed\n---\n"), ["SPEC-001"]);
});

test("SPEC-002: name differs from the directory, or breaks the character rules", () => {
  assert.deepEqual(only("reviewing-patches", frontmatterFor("reviewing-patches", { name: "reviewing-diffs" })), ["SPEC-002"]);
  assert.ok(only("reviewing-patches", frontmatterFor("reviewing-patches", { name: "Reviewing-Patches" })).includes("SPEC-002"));
  assert.ok(only("reviewing-patches", frontmatterFor("reviewing-patches", { name: "reviewing--patches" })).includes("SPEC-002"));
});

test("SPEC-003: description longer than 1024 characters", () => {
  const description = `${"Checks things. ".repeat(80)}Use when needed.`;
  assert.deepEqual(only("reviewing-patches", frontmatterFor("reviewing-patches", { description })), ["SPEC-003"]);
});

test("SPEC-004: a client-specific field is rejected", () => {
  assert.deepEqual(only("reviewing-patches", frontmatterFor("reviewing-patches", { extra: ["argument-hint: \"[file]\""] })), ["SPEC-004"]);
  assert.deepEqual(only("reviewing-patches", frontmatterFor("reviewing-patches", { extra: ["disable-model-invocation: true"] })), ["SPEC-004"]);
});

test("SPEC-005: compatibility over 500 characters", () => {
  assert.deepEqual(only("reviewing-patches", frontmatterFor("reviewing-patches", { extra: [`compatibility: ${"x".repeat(501)}`] })), ["SPEC-005"]);
});

test("SPEC-005: compatibility and allowed-tools accepted when well-formed", () => {
  assert.deepEqual(only("reviewing-patches", frontmatterFor("reviewing-patches", { extra: ["compatibility: Requires git", "allowed-tools: Bash(git:*) Read"] })), []);
});

test("SKL-001: name must start with a gerund", () => {
  const root = makeRepo();
  addSkill(root, "patch-reviewer", { frontmatter: frontmatterFor("patch-reviewer") });
  assert.deepEqual(errorIds(check(root)), ["SKL-001"]);
});

test("SKL-001: 'ring' is too short to count as a gerund", () => {
  const root = makeRepo();
  addSkill(root, "ring-tools");
  assert.deepEqual(errorIds(check(root)), ["SKL-001"]);
});

test("SKL-002: reserved word in the name", () => {
  const root = makeRepo();
  addSkill(root, "parsing-claude-logs");
  assert.deepEqual(errorIds(check(root)), ["SKL-002"]);
});

test("SKL-002: XML tags in the description", () => {
  const description = "Reviews <patch> files. Use when reviewing.";
  assert.deepEqual(only("reviewing-patches", frontmatterFor("reviewing-patches", { description })), ["SKL-002"]);
});

test("SKL-003: description without a 'Use when' clause", () => {
  assert.deepEqual(only("reviewing-patches", frontmatterFor("reviewing-patches", { description: "Reviews patches like a senior engineer." })), ["SKL-003"]);
});

test("SKL-003: 'Use this skill when' is accepted", () => {
  assert.deepEqual(only("reviewing-patches", frontmatterFor("reviewing-patches", { description: "Reviews patches. Use this skill when a .patch is attached." })), []);
});

test("SKL-004: description in the first or second person", () => {
  assert.deepEqual(only("reviewing-patches", frontmatterFor("reviewing-patches", { description: "I review patches. Use when asked." })), ["SKL-004"]);
  assert.deepEqual(only("reviewing-patches", frontmatterFor("reviewing-patches", { description: "You can review patches. Use when asked." })), ["SKL-004"]);
});

test("SKL-005: metadata contract", () => {
  assert.deepEqual(only("reviewing-patches", frontmatterFor("reviewing-patches", { version: "1.0" })), ["SKL-005"]);
  assert.deepEqual(only("reviewing-patches", frontmatterFor("reviewing-patches", { status: "beta" })), ["SKL-005"]);
  assert.deepEqual(only("reviewing-patches", frontmatterFor("reviewing-patches", { category: "misc" })), ["SKL-005"]);
  assert.deepEqual(only("reviewing-patches", frontmatterFor("reviewing-patches", { metadataExtra: ["author: someone"] })), ["SKL-005"]);
});

test("SKL-005: an unquoted version parses as a number and is rejected", () => {
  const frontmatter = frontmatterFor("reviewing-patches").replace('version: "0.1.0"', "version: 1.5");
  assert.deepEqual(only("reviewing-patches", frontmatter), ["SKL-005"]);
});

test("SKL-006: license is required", () => {
  assert.deepEqual(only("reviewing-patches", frontmatterFor("reviewing-patches", { license: null })), ["SKL-006"]);
});

test("SKL-007: deprecated skills name their replacement; others do not", () => {
  assert.deepEqual(only("reviewing-patches", frontmatterFor("reviewing-patches", { status: "deprecated" })), ["SKL-007"]);
  assert.deepEqual(only("reviewing-patches", frontmatterFor("reviewing-patches", { status: "deprecated", metadataExtra: ["superseded-by: none"] })), []);
  assert.deepEqual(only("reviewing-patches", frontmatterFor("reviewing-patches", { status: "deprecated", metadataExtra: ["superseded-by: reviewing-diffs"] })), ["SKL-007"]);
  assert.deepEqual(only("reviewing-patches", frontmatterFor("reviewing-patches", { metadataExtra: ["superseded-by: none"] })), ["SKL-007"]);
});

test("SKL-007: replacement that exists in the repository", () => {
  const root = makeRepo();
  addSkill(root, "reviewing-diffs");
  addSkill(root, "reviewing-patches", { frontmatter: frontmatterFor("reviewing-patches", { status: "deprecated", metadataExtra: ["superseded-by: reviewing-diffs"] }) });
  assert.deepEqual(errorIds(check(root)), []);
});
