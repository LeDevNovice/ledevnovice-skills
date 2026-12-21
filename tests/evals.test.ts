import { test } from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { addSkill, benchmark, check, errorIds, evalsFor, frontmatterFor, makeRepo, refreshCatalog, writeFile, writeJson } from "./helpers.ts";

const NAME = "reviewing-patches";

function queries(prefix: string, positives: number, negatives: number): unknown[] {
  return [
    ...Array.from({ length: positives }, (_, i) => ({ query: `${prefix} positive ${i}`, should_trigger: true })),
    ...Array.from({ length: negatives }, (_, i) => ({ query: `${prefix} negative ${i}`, should_trigger: false })),
  ];
}

/** A stable skill with everything SKL-014..016 ask for. */
function stableRepo(): string {
  const root = makeRepo();
  addSkill(root, NAME, { frontmatter: frontmatterFor(NAME, { status: "stable", version: "1.2.3" }) });
  writeJson(root, `skills/${NAME}/evals/train_queries.json`, queries("train", 6, 6));
  writeJson(root, `skills/${NAME}/evals/validation_queries.json`, queries("validation", 4, 4));
  writeJson(root, `skills/${NAME}/evals/benchmark.json`, benchmark("1.2.0", 0.25));
  refreshCatalog(root);
  return root;
}

test("a stable skill with evals, triggers and a positive benchmark passes", () => {
  assert.deepEqual(check(stableRepo()), []);
});

test("SKL-014: evals.json missing, too small, wrong skill, duplicate ids, missing input file", () => {
  let root = makeRepo();
  addSkill(root, NAME);
  rmSync(join(root, "skills", NAME, "evals", "evals.json"));
  assert.deepEqual(errorIds(check(root)), ["SKL-014"]);

  root = makeRepo();
  addSkill(root, NAME, { evals: evalsFor(NAME, 2) });
  assert.deepEqual(errorIds(check(root)), ["SKL-014"]);

  root = makeRepo();
  addSkill(root, NAME, { evals: evalsFor("other-skill") });
  assert.deepEqual(errorIds(check(root)), ["SKL-014"]);

  root = makeRepo();
  addSkill(root, NAME, { evals: { skill_name: NAME, evals: [1, 1, 2].map((id) => ({ id, prompt: "p", expected_output: "o" })) } });
  assert.deepEqual(errorIds(check(root)), ["SKL-014"]);

  root = makeRepo();
  addSkill(root, NAME, { evals: { skill_name: NAME, evals: [1, 2, 3].map((id) => ({ id, prompt: "p", expected_output: "o", files: ["evals/files/missing.patch"] })) } });
  assert.deepEqual(errorIds(check(root)), ["SKL-014"]);
  writeFile(root, `skills/${NAME}/evals/files/missing.patch`, "diff\n");
  assert.deepEqual(errorIds(check(root)), []);
});

test("SKL-014: invalid JSON and unknown fields", () => {
  const root = makeRepo();
  addSkill(root, NAME);
  writeFile(root, `skills/${NAME}/evals/evals.json`, "{ not json");
  assert.deepEqual(errorIds(check(root)), ["SKL-014"]);
  writeJson(root, `skills/${NAME}/evals/evals.json`, { ...(evalsFor(NAME) as object), extra: true });
  assert.deepEqual(errorIds(check(root)), ["SKL-014"]);
});

test("SKL-015: the same query in train and validation leaks the split", () => {
  const root = makeRepo();
  addSkill(root, NAME);
  writeJson(root, `skills/${NAME}/evals/train_queries.json`, [{ query: "Review this patch", should_trigger: true }]);
  writeJson(root, `skills/${NAME}/evals/validation_queries.json`, [{ query: "review this patch ", should_trigger: true }]);
  assert.deepEqual(errorIds(check(root)), ["SKL-015"]);
});

test("SKL-015: trigger files are optional while experimental", () => {
  const root = makeRepo();
  addSkill(root, NAME);
  writeJson(root, `skills/${NAME}/evals/train_queries.json`, queries("t", 1, 0));
  assert.deepEqual(errorIds(check(root)), []);
});

test("SKL-015: a stable skill needs both files, both labels in each, 20+ queries", () => {
  let root = stableRepo();
  rmSync(join(root, "skills", NAME, "evals", "validation_queries.json"));
  assert.deepEqual(errorIds(check(root)), ["SKL-015"]);

  root = stableRepo();
  writeJson(root, `skills/${NAME}/evals/validation_queries.json`, queries("validation", 8, 0));
  assert.deepEqual(errorIds(check(root)), ["SKL-015"]);

  root = stableRepo();
  writeJson(root, `skills/${NAME}/evals/train_queries.json`, queries("train", 3, 3));
  assert.deepEqual(errorIds(check(root)), ["SKL-015"]);
});

test("SKL-016: a stable skill needs a benchmark", () => {
  const root = stableRepo();
  rmSync(join(root, "skills", NAME, "evals", "benchmark.json"));
  refreshCatalog(root);
  assert.deepEqual(errorIds(check(root)), ["SKL-016"]);
});

test("SKL-016: zero or negative delta blocks stable", () => {
  for (const delta of [0, -0.1]) {
    const root = stableRepo();
    writeJson(root, `skills/${NAME}/evals/benchmark.json`, benchmark("1.2.0", delta));
    refreshCatalog(root);
    assert.deepEqual(errorIds(check(root)), ["SKL-016"], String(delta));
  }
});

test("SKL-016: benchmark from another minor version is stale", () => {
  const root = stableRepo();
  writeJson(root, `skills/${NAME}/evals/benchmark.json`, benchmark("1.1.9", 0.2));
  refreshCatalog(root);
  assert.deepEqual(errorIds(check(root)), ["SKL-016"]);
});

test("SKL-016: an invalid benchmark is reported even while experimental", () => {
  const root = makeRepo();
  addSkill(root, NAME);
  writeJson(root, `skills/${NAME}/evals/benchmark.json`, { run_summary: {} });
  refreshCatalog(root);
  assert.deepEqual(errorIds(check(root)), ["SKL-016"]);
});
