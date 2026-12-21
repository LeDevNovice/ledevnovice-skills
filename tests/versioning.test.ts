import { test } from "node:test";
import assert from "node:assert/strict";
import { isGreater } from "../tools/lib/rules/versioning.ts";
import { addSkill, check, errorIds, frontmatterFor, git, makeRepo, refreshCatalog, writeFile } from "./helpers.ts";

const NAME = "reviewing-patches";

function repoOnMain(): string {
  const root = makeRepo();
  addSkill(root, NAME);
  git(root, ["init", "-q", "-b", "main"]);
  git(root, ["-c", "user.name=t", "-c", "user.email=t@t", "add", "-A"]);
  git(root, ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "chore: init"]);
  git(root, ["checkout", "-q", "-b", "change"]);
  return root;
}

function commit(root: string): void {
  git(root, ["add", "-A"]);
  git(root, ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "feat: change"]);
}

test("isGreater compares semver numerically", () => {
  assert.equal(isGreater("0.1.1", "0.1.0"), true);
  assert.equal(isGreater("0.10.0", "0.9.9"), true);
  assert.equal(isGreater("1.0.0", "1.0.0"), false);
  assert.equal(isGreater("0.9.0", "1.0.0"), false);
  assert.equal(isGreater(undefined, "1.0.0"), false);
});

test("SKL-017: changed skill without a version bump fails, committed or not", () => {
  const root = repoOnMain();
  writeFile(root, `skills/${NAME}/SKILL.md`, `${frontmatterFor(NAME)}\n# ${NAME}\n\nDo the thing better.\n`);
  assert.deepEqual(errorIds(check(root, { base: "main" })), ["SKL-017"]);
  commit(root);
  assert.deepEqual(errorIds(check(root, { base: "main" })), ["SKL-017"]);
});

test("SKL-017: a change to an eval file also needs a bump", () => {
  const root = repoOnMain();
  writeFile(root, `skills/${NAME}/evals/files/case.txt`, "input\n");
  commit(root);
  assert.deepEqual(errorIds(check(root, { base: "main" })), ["SKL-017"]);
});

test("SKL-017: a bumped version passes", () => {
  const root = repoOnMain();
  writeFile(root, `skills/${NAME}/SKILL.md`, `${frontmatterFor(NAME, { version: "0.1.1" })}\n# ${NAME}\n\nDo the thing better.\n`);
  refreshCatalog(root);
  commit(root);
  assert.deepEqual(errorIds(check(root, { base: "main" })), []);
});

test("SKL-017: an unchanged skill and a new skill pass; no base, no check", () => {
  const root = repoOnMain();
  addSkill(root, "reviewing-diffs");
  commit(root);
  assert.deepEqual(errorIds(check(root, { base: "main" })), []);
  writeFile(root, `skills/${NAME}/SKILL.md`, `${frontmatterFor(NAME)}\n# changed\n`);
  assert.deepEqual(errorIds(check(root)).filter((id) => id === "SKL-017"), []);
});
