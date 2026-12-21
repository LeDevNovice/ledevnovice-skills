import { existsSync } from "node:fs";
import { join } from "node:path";
import { MIN_EVAL_CASES, MIN_TRIGGER_QUERIES_FOR_STABLE } from "../policy.ts";
import { validateAgainst } from "../schemas.ts";
import { metadataOf, readJson } from "../skill.ts";
import type { Finding, Skill, SkillRule } from "../types.ts";

function finding(rule: string, skill: Skill, file: string, message: string): Finding {
  return { rule, severity: "error", skill: skill.dirName, file: `${skill.relDir}/${file}`, message };
}

interface EvalCase {
  id: number;
  files?: string[];
}
interface TriggerQuery {
  query: string;
  should_trigger: boolean;
}

export const TRIGGER_FILES = ["evals/train_queries.json", "evals/validation_queries.json"] as const;

/** Loads a trigger file; returns undefined when absent, findings when invalid. */
export function loadTriggerFile(skill: Skill, file: string): { queries: TriggerQuery[] | undefined; findings: Finding[] } {
  const path = join(skill.dir, file);
  if (!existsSync(path)) return { queries: undefined, findings: [] };
  const { value, error } = readJson(path);
  if (error) return { queries: undefined, findings: [finding("SKL-015", skill, file, `not valid JSON: ${error}`)] };
  const errors = validateAgainst("trigger-queries", value);
  if (errors.length > 0) return { queries: undefined, findings: errors.map((e) => finding("SKL-015", skill, file, e)) };
  return { queries: value as TriggerQuery[], findings: [] };
}

function majorMinor(version: string | undefined): string | undefined {
  return version?.split(".").slice(0, 2).join(".");
}

export const evalRules: SkillRule[] = [
  {
    id: "SKL-014",
    scope: "skill",
    summary: `evals/evals.json is valid, names the skill, has at least ${MIN_EVAL_CASES} cases with unique ids, and its input files exist.`,
    check(skill) {
      const file = "evals/evals.json";
      const path = join(skill.dir, file);
      if (!existsSync(path)) return [finding("SKL-014", skill, file, "missing: write the evals before the instructions (ADR-0004)")];
      const { value, error } = readJson(path);
      if (error) return [finding("SKL-014", skill, file, `not valid JSON: ${error}`)];
      const schemaErrors = validateAgainst("evals", value);
      if (schemaErrors.length > 0) return schemaErrors.map((e) => finding("SKL-014", skill, file, e));
      const doc = value as { skill_name: string; evals: EvalCase[] };
      const out: Finding[] = [];
      if (doc.skill_name !== skill.dirName) out.push(finding("SKL-014", skill, file, `skill_name "${doc.skill_name}" must be "${skill.dirName}"`));
      if (doc.evals.length < MIN_EVAL_CASES) out.push(finding("SKL-014", skill, file, `${doc.evals.length} eval case(s); at least ${MIN_EVAL_CASES} are required`));
      const ids = doc.evals.map((e) => e.id);
      const duplicates = ids.filter((id, index) => ids.indexOf(id) !== index);
      if (duplicates.length > 0) out.push(finding("SKL-014", skill, file, `duplicate eval id(s): ${[...new Set(duplicates)].join(", ")}`));
      for (const evalCase of doc.evals) {
        for (const input of evalCase.files ?? []) {
          if (!existsSync(join(skill.dir, input))) out.push(finding("SKL-014", skill, file, `eval ${evalCase.id}: input file "${input}" does not exist`));
        }
      }
      return out;
    },
  },
  {
    id: "SKL-015",
    scope: "skill",
    summary: `Trigger queries are valid and never shared between train and validation; a stable skill has both files, each with positive and negative queries, ${MIN_TRIGGER_QUERIES_FOR_STABLE}+ in total.`,
    check(skill) {
      const out: Finding[] = [];
      const loaded = TRIGGER_FILES.map((file) => ({ file, ...loadTriggerFile(skill, file) }));
      for (const entry of loaded) out.push(...entry.findings);
      const [train, validation] = loaded;
      if (train?.queries && validation?.queries) {
        const trainSet = new Set(train.queries.map((q) => q.query.trim().toLowerCase()));
        for (const q of validation.queries) {
          if (trainSet.has(q.query.trim().toLowerCase())) {
            out.push(finding("SKL-015", skill, "evals/validation_queries.json", `query also in the train set (leaks the validation split): "${q.query.slice(0, 60)}"`));
          }
        }
      }
      if (metadataOf(skill).status !== "stable") return out;
      let total = 0;
      for (const entry of loaded) {
        if (entry.findings.length > 0) continue;
        if (!entry.queries) {
          out.push(finding("SKL-015", skill, entry.file, "missing: a stable skill needs train and validation trigger queries"));
          continue;
        }
        total += entry.queries.length;
        const labels = new Set(entry.queries.map((q) => q.should_trigger));
        if (!labels.has(true) || !labels.has(false)) {
          out.push(finding("SKL-015", skill, entry.file, "needs both should_trigger: true and should_trigger: false queries"));
        }
      }
      if (loaded.every((e) => e.queries) && total < MIN_TRIGGER_QUERIES_FOR_STABLE) {
        out.push(finding("SKL-015", skill, "evals/train_queries.json", `${total} trigger queries in total; a stable skill needs at least ${MIN_TRIGGER_QUERIES_FOR_STABLE}`));
      }
      return out;
    },
  },
  {
    id: "SKL-016",
    scope: "skill",
    summary: "A stable skill has a valid evals/benchmark.json for its current major.minor version showing a positive pass-rate delta over its baseline.",
    check(skill) {
      const file = "evals/benchmark.json";
      const path = join(skill.dir, file);
      const meta = metadataOf(skill);
      if (!existsSync(path)) {
        return meta.status === "stable" ? [finding("SKL-016", skill, file, "missing: a stable skill must show its measured gain (tools/record-benchmark.ts)")] : [];
      }
      const { value, error } = readJson(path);
      if (error) return [finding("SKL-016", skill, file, `not valid JSON: ${error}`)];
      const errors = validateAgainst("benchmark", value);
      if (errors.length > 0) return errors.map((e) => finding("SKL-016", skill, file, e));
      if (meta.status !== "stable") return [];
      const doc = value as { recorded: { skill_version: string }; run_summary: { delta: { pass_rate: number } } };
      const out: Finding[] = [];
      if (majorMinor(doc.recorded.skill_version) !== majorMinor(meta.version)) {
        out.push(finding("SKL-016", skill, file, `benchmark was recorded for ${doc.recorded.skill_version}; re-run it for ${meta.version ?? "the current version"}`));
      }
      if (!(doc.run_summary.delta.pass_rate > 0)) {
        out.push(finding("SKL-016", skill, file, `pass-rate delta is ${doc.run_summary.delta.pass_rate}; a stable skill must beat its baseline`));
      }
      return out;
    },
  },
];
