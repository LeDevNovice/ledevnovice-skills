#!/usr/bin/env node
/**
 * Runs every house rule (docs/authoring.md) on the repository.
 *
 *   node tools/check.ts                      all skills + repository rules
 *   node tools/check.ts --skill <name>       one skill, skill rules only (used by the edit hook)
 *   node tools/check.ts --base origin/main   also enforce version bumps (SKL-017)
 *   node tools/check.ts --strict             warnings fail too
 *   node tools/check.ts --format github      GitHub Actions annotations
 *
 * Exit codes: 0 clean, 1 rule failures, 2 usage error.
 */
import { parseArgs } from "node:util";
import { resolve } from "node:path";
import { loadRepo } from "./lib/skill.ts";
import { runRules } from "./lib/rules/index.ts";
import { format, outcome, type Format } from "./lib/report.ts";

const FORMATS: readonly Format[] = ["text", "json", "github"];

function main(): number {
  let values;
  try {
    ({ values } = parseArgs({
      options: {
        root: { type: "string", default: process.cwd() },
        skill: { type: "string" },
        base: { type: "string" },
        strict: { type: "boolean", default: false },
        format: { type: "string", default: "text" },
      },
      strict: true,
    }));
  } catch (err) {
    console.error((err as Error).message);
    return 2;
  }
  const style = values.format as Format;
  if (!FORMATS.includes(style)) {
    console.error(`--format must be one of ${FORMATS.join(", ")}`);
    return 2;
  }
  const repo = loadRepo(resolve(values.root));
  if (values.skill && !repo.skills.some((s) => s.dirName === values.skill)) {
    console.error(`no skill named "${values.skill}" in skills/`);
    return 2;
  }
  const findings = runRules(repo, { base: values.base, onlySkill: values.skill });
  const result = outcome(findings, values.strict);
  if (findings.length > 0) console.log(format(findings, style));
  if (style !== "json") {
    const scope = values.skill ? `skill ${values.skill}` : `${repo.skills.length} skill(s)`;
    console.log(`${result.exitCode === 0 ? "✓" : "✗"} ${scope}: ${result.errors} error(s), ${result.warnings} warning(s)`);
  }
  return result.exitCode;
}

process.exitCode = main();
