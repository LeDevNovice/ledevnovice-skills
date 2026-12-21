import { TRIGGER_RATE_THRESHOLD } from "./policy.ts";

export type Split = "train" | "validation";

export interface TriggerCase {
  /** Skill whose trigger file holds the query. */
  owner: string;
  split: Split;
  query: string;
  should_trigger: boolean;
}

export interface CaseResult extends TriggerCase {
  runs: number;
  /** For each skill, how many runs invoked it. */
  invoked: Record<string, number>;
}

export function rate(result: CaseResult, skill: string): number {
  return result.runs === 0 ? 0 : (result.invoked[skill] ?? 0) / result.runs;
}

/** agentskills.io: should-trigger passes above the threshold, should-not-trigger below it. */
export function passes(result: CaseResult, threshold = TRIGGER_RATE_THRESHOLD): boolean {
  const r = rate(result, result.owner);
  return result.should_trigger ? r > threshold : r < threshold;
}

export interface SplitScore {
  passed: number;
  total: number;
}

export interface SkillScore {
  skill: string;
  train: SplitScore;
  validation: SplitScore;
  failures: CaseResult[];
}

export function scoreBySkill(results: CaseResult[], threshold = TRIGGER_RATE_THRESHOLD): SkillScore[] {
  const bySkill = new Map<string, SkillScore>();
  for (const result of results) {
    let score = bySkill.get(result.owner);
    if (!score) {
      score = { skill: result.owner, train: { passed: 0, total: 0 }, validation: { passed: 0, total: 0 }, failures: [] };
      bySkill.set(result.owner, score);
    }
    const split = score[result.split];
    split.total += 1;
    if (passes(result, threshold)) split.passed += 1;
    else score.failures.push(result);
  }
  return [...bySkill.values()].sort((a, b) => a.skill.localeCompare(b.skill));
}

export interface Shadowing {
  /** Skill that should have handled the query. */
  expected: string;
  /** Skill the agent picked instead. */
  chosen: string;
  query: string;
  rate: number;
}

/**
 * Library mode: with every skill installed, a should-trigger query that the
 * owner misses while another skill takes it is shadowing (SkillSeam P3/P4,
 * "More Skills, Worse Agents?"). Queries are attributed to their owner only.
 */
export function findShadowing(results: CaseResult[], threshold = TRIGGER_RATE_THRESHOLD): Shadowing[] {
  const out: Shadowing[] = [];
  for (const result of results) {
    if (!result.should_trigger || rate(result, result.owner) > threshold) continue;
    for (const [skill, count] of Object.entries(result.invoked)) {
      if (skill === result.owner) continue;
      const r = count / result.runs;
      if (r > threshold) out.push({ expected: result.owner, chosen: skill, query: result.query, rate: r });
    }
  }
  return out;
}

export interface StreamSummary {
  /** Skills the agent invoked. */
  invoked: string[];
  /** Skills the session loaded, from the init event; undefined if no init event was seen. */
  loaded: string[] | undefined;
  /** Error reported by the final result event, if any. */
  error: string | undefined;
}

/** Reads a Claude Code `--output-format stream-json` transcript. */
export function summarizeStream(lines: string[]): StreamSummary {
  let loaded: string[] | undefined;
  let error: string | undefined;
  for (const line of lines) {
    let event: { type?: string; subtype?: string; skills?: unknown; is_error?: unknown; result?: unknown; terminal_reason?: unknown };
    try {
      event = JSON.parse(line) as typeof event;
    } catch {
      continue;
    }
    if (event.type === "system" && event.subtype === "init" && Array.isArray(event.skills)) {
      loaded = event.skills.filter((s): s is string => typeof s === "string").map((s) => s.replace(/^.*:/, ""));
    }
    if (event.type === "result" && event.is_error === true) {
      error = typeof event.result === "string" ? event.result : String(event.terminal_reason ?? "unknown error");
    }
  }
  return { invoked: skillsInvokedFromStream(lines), loaded, error };
}

/** Skills invoked in a Claude Code `--output-format stream-json` transcript. */
export function skillsInvokedFromStream(lines: string[]): string[] {
  const invoked = new Set<string>();
  for (const line of lines) {
    let event: unknown;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    const content = (event as { type?: string; message?: { content?: unknown } }).message?.content;
    if ((event as { type?: string }).type !== "assistant" || !Array.isArray(content)) continue;
    for (const block of content as { type?: string; name?: string; input?: Record<string, unknown> }[]) {
      if (block.type !== "tool_use") continue;
      if (block.name === "Skill" && typeof block.input?.["skill"] === "string") {
        invoked.add(block.input["skill"].replace(/^.*:/, ""));
      }
      const path = block.input?.["file_path"];
      if (block.name === "Read" && typeof path === "string") {
        const match = /\.claude\/skills\/([^/]+)\/SKILL\.md$/.exec(path);
        if (match?.[1]) invoked.add(match[1]);
      }
    }
  }
  return [...invoked];
}
