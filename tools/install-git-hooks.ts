#!/usr/bin/env node
/**
 * npm "prepare" step: points git at .githooks/ so every clone runs the same
 * commit gates, whatever agent or editor made the change. No-op outside a git
 * checkout and in CI, where the workflow runs the same checks itself.
 */
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";

if (process.env["CI"]) process.exit(0);
if (!existsSync(".git")) process.exit(0);
try {
  execFileSync("git", ["config", "core.hooksPath", ".githooks"], { stdio: "ignore" });
  console.log("✓ git hooks enabled (.githooks/)");
} catch {
  console.log("- git not available: hooks not enabled");
}
