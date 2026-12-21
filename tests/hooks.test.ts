import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { decide } from "../tools/hooks/guard-rule-files.ts";
import { lintAfterEdit, skillOf } from "../tools/hooks/lint-on-edit.ts";
import { addSkill, makeRepo, node, readJsonFile, REPO_ROOT, writeFile } from "./helpers.ts";

const env = (extra: Record<string, string> = {}): NodeJS.ProcessEnv => ({ CLAUDE_PROJECT_DIR: "/repo", ...extra });

test("guard: rule files are blocked for agents", () => {
  for (const path of ["schemas/evals.schema.json", "tools/check.ts", "tests/x.test.ts", "template/SKILL.md.tmpl", ".claude/settings.json", ".github/workflows/ci.yml", ".githooks/pre-commit", "docs/authoring.md", "docs/adr/0001-x.md", "package.json", "package-lock.json", "tsconfig.json"]) {
    assert.equal(decide({ tool_input: { file_path: `/repo/${path}` } }, env()).allow, false, path);
  }
});

test("guard: skills, docs and README stay editable; relative paths resolve; notebooks covered", () => {
  for (const path of ["skills/reviewing-patches/SKILL.md", "README.md", "docs/evaluating.md", "AGENTS.md"]) {
    assert.equal(decide({ tool_input: { file_path: `/repo/${path}` } }, env()).allow, true, path);
  }
  assert.equal(decide({ tool_input: { file_path: "tools/check.ts" } }, env()).allow, false);
  assert.equal(decide({ tool_input: { notebook_path: "/repo/tools/x.ipynb" } }, env()).allow, false);
  assert.equal(decide({ tool_input: { file_path: "/elsewhere/tools/x.ts" } }, env()).allow, true, "outside the project");
});

test("guard: a human lifts it with SKILLS_REPO_ALLOW_RULE_EDITS=1", () => {
  assert.equal(decide({ tool_input: { file_path: "/repo/tools/check.ts" } }, env({ SKILLS_REPO_ALLOW_RULE_EDITS: "1" })).allow, true);
});

test("guard script: exit 2 with a reason on stderr, exit 0 otherwise, never blocks on bad input", () => {
  const blocked = node(["tools/hooks/guard-rule-files.ts"], { input: JSON.stringify({ tool_name: "Edit", tool_input: { file_path: join(REPO_ROOT, "tools/check.ts") } }), env: { CLAUDE_PROJECT_DIR: REPO_ROOT, SKILLS_REPO_ALLOW_RULE_EDITS: "" } });
  assert.equal(blocked.status, 2);
  assert.match(blocked.stderr, /protected from agent edits/);
  const allowed = node(["tools/hooks/guard-rule-files.ts"], { input: JSON.stringify({ tool_name: "Write", tool_input: { file_path: join(REPO_ROOT, "skills/x/SKILL.md") } }), env: { CLAUDE_PROJECT_DIR: REPO_ROOT } });
  assert.equal(allowed.status, 0);
  assert.equal(node(["tools/hooks/guard-rule-files.ts"], { input: "garbage" }).status, 0);
});

test("lint-on-edit: only files inside a skill are checked", () => {
  assert.equal(skillOf("/repo", "/repo/skills/reviewing-patches/references/a.md"), "reviewing-patches");
  assert.equal(skillOf("/repo", "/repo/README.md"), undefined);
  assert.equal(skillOf("/repo", "skills/reviewing-patches/SKILL.md"), "reviewing-patches");
});

test("lint-on-edit: reports the remaining errors of the edited skill only", () => {
  const root = makeRepo();
  addSkill(root, "reviewing-patches");
  addSkill(root, "drafting-specs", { body: "TODO: later" });
  assert.equal(lintAfterEdit(root, join(root, "skills/reviewing-patches/SKILL.md")), undefined);
  const message = lintAfterEdit(root, join(root, "skills/drafting-specs/SKILL.md"));
  assert.match(message ?? "", /drafting-specs still breaks 1 house rule/);
  assert.match(message ?? "", /SKL-012/);
});

test("lint-on-edit script: exit 2 with the findings for a broken skill", () => {
  const root = makeRepo();
  addSkill(root, "reviewing-patches");
  writeFile(root, "skills/reviewing-patches/SKILL.md", "no frontmatter\n");
  const result = node(["tools/hooks/lint-on-edit.ts"], { input: JSON.stringify({ tool_name: "Write", tool_input: { file_path: join(root, "skills/reviewing-patches/SKILL.md") } }), env: { CLAUDE_PROJECT_DIR: root } });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /SPEC-001/);
});

test("settings.json wires both hooks to the scripts that exist", () => {
  const settings = readJsonFile<{ hooks: Record<string, { matcher: string; hooks: { command: string }[] }[]> }>(REPO_ROOT, ".claude/settings.json");
  assert.match(settings.hooks["PreToolUse"]?.[0]?.hooks[0]?.command ?? "", /tools\/hooks\/guard-rule-files\.ts/);
  assert.match(settings.hooks["PostToolUse"]?.[0]?.hooks[0]?.command ?? "", /tools\/hooks\/lint-on-edit\.ts/);
  assert.match(settings.hooks["PreToolUse"]?.[0]?.matcher ?? "", /Edit/);
});
