#!/usr/bin/env node
/**
 * Regenerates the skill catalog in README.md from the skills' frontmatter and benchmarks.
 *
 *   node tools/catalog.ts           rewrite the block between the catalog markers
 *   node tools/catalog.ts --check   exit 1 if the README is out of date (CI)
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { readmeIsCurrent, updateReadme } from "./lib/catalog.ts";
import { loadRepo } from "./lib/skill.ts";

const { values } = parseArgs({
  options: {
    root: { type: "string", default: process.cwd() },
    check: { type: "boolean", default: false },
  },
});

const root = resolve(values.root);
const repo = loadRepo(root);

if (values.check) {
  const status = readmeIsCurrent(root, repo);
  console.log(status.ok ? "✓ README catalog is current" : `✗ ${status.reason}`);
  process.exitCode = status.ok ? 0 : 1;
} else {
  const path = join(root, "README.md");
  const updated = updateReadme(readFileSync(path, "utf8"), repo);
  if (updated === undefined) {
    console.error("README.md has no catalog markers");
    process.exitCode = 1;
  } else {
    writeFileSync(path, updated);
    console.log(`✓ catalog written (${repo.skills.length} skill(s))`);
  }
}
