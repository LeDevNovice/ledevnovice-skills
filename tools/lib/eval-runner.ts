/**
 * Output-quality evals of one skill, run with Claude Code in non-interactive
 * mode (`claude -p`): every review run is a fresh process in a throwaway copy of
 * its case, with the skill (with_skill) or with every skill turned off
 * (without_skill). Each finished run is saved at once, so a run that stops on a
 * usage limit loses at most the run in progress and the next call resumes.
 * A blind grader (one `claude -p` per case) then scores every reply against the
 * case's expected output and assertions (ADR-0004).
 */
import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const CONFIGS = ["with_skill", "without_skill"] as const;
export type Config = (typeof CONFIGS)[number];

export interface EvalCase {
  id: number;
  prompt: string;
  expected_output: string;
  assertions?: string[];
}

export interface RunPlanItem {
  evalId: number;
  config: Config;
  run: number;
}

/** What one `claude -p` stream told us. */
export interface StreamSummary {
  text: string;
  structured?: unknown;
  isError: boolean;
  errorText?: string | undefined;
  /** The plan's usage limit rejected the run: nothing it produced is kept. */
  limitHit: boolean;
  resetsAt?: number | undefined;
  /** Highest plan utilization reported by rate_limit_event, from 0 to 1. */
  utilization?: number | undefined;
  /** Which window that utilization is about, when Claude Code says (five_hour, seven_day...). */
  window?: string | undefined;
  loadedSkills: string[];
  invokedSkills: string[];
  model?: string | undefined;
  /** Claude Code version, from the init event. */
  agentVersion?: string | undefined;
  costUsd?: number | undefined;
  tokens?: number | undefined;
  turns?: number | undefined;
  /** Tool calls the permission system refused: tool name and a short input. */
  denials: { tool: string; input: string }[];
}

export interface SavedRun extends RunPlanItem {
  reply: string;
  model?: string | undefined;
  agent_version?: string | undefined;
  skill_used: boolean;
  other_skills: string[];
  cost_usd?: number | undefined;
  tokens?: number | undefined;
  turns?: number | undefined;
  duration_ms: number;
  date: string;
}

export function planRuns(evals: EvalCase[], runs: number, only?: number[], configs: readonly Config[] = CONFIGS): RunPlanItem[] {
  const plan: RunPlanItem[] = [];
  for (const e of evals) {
    if (only && !only.includes(e.id)) continue;
    for (let run = 1; run <= runs; run++) for (const config of configs) plan.push({ evalId: e.id, config, run });
  }
  return plan;
}

export function runFile(iterationDir: string, item: RunPlanItem): string {
  return join(iterationDir, "runs", String(item.evalId), `${item.config}-${item.run}.json`);
}

/** The case folder a prompt names as WORKSPACE/<name>, copied for each run. */
export function caseDirOf(prompt: string): string | undefined {
  return /WORKSPACE\/([^/\s"'`]+)/.exec(prompt)?.[1];
}

/**
 * The path the prompt names under WORKSPACE (WORKSPACE/<case>/repo), which becomes
 * the run's working directory: Claude Code asks before running git after a cd
 * into another directory, and nobody answers in a non-interactive run.
 */
export function repoPathOf(prompt: string): string | undefined {
  return /WORKSPACE\/([^\s"'`,;)]+)/.exec(prompt)?.[1]?.replace(/[.:?!]+$/, "");
}

const LIMIT_TEXT = /(hit your (session|weekly|opus|sonnet|fable) limit|usage limit|out of (extra )?usage|limit reached|resets? \d)/i;

function utilizationOf(value: unknown): number | undefined {
  if (typeof value !== "number" || Number.isNaN(value)) return undefined;
  return value > 1 ? value / 100 : value;
}

export function summarizeEvalStream(lines: string[]): StreamSummary {
  const summary: StreamSummary = { text: "", isError: false, limitHit: false, loadedSkills: [], invokedSkills: [], denials: [] };
  const replies: string[] = [];
  for (const line of lines) {
    let event: Record<string, any>;
    try {
      event = JSON.parse(line) as Record<string, any>;
    } catch {
      continue;
    }
    if (event["type"] === "system" && event["subtype"] === "init") {
      summary.loadedSkills = Array.isArray(event["skills"]) ? (event["skills"] as string[]) : [];
      summary.model = typeof event["model"] === "string" ? event["model"] : undefined;
      if (typeof event["claude_code_version"] === "string") summary.agentVersion = event["claude_code_version"];
    } else if (event["type"] === "rate_limit_event") {
      const info = (event["rate_limit_info"] ?? {}) as Record<string, unknown>;
      const u = utilizationOf(info["utilization"]);
      if (u !== undefined && u >= (summary.utilization ?? 0)) {
        summary.utilization = u;
        const kind = info["rateLimitType"] ?? info["rate_limit_type"];
        if (typeof kind === "string") summary.window = kind;
      }
      if (typeof info["resetsAt"] === "number") summary.resetsAt = info["resetsAt"];
      if (info["status"] === "rejected") summary.limitHit = true;
    } else if (event["type"] === "assistant") {
      for (const block of (event["message"]?.["content"] ?? []) as Record<string, any>[]) {
        if (block["type"] !== "tool_use") continue;
        if (block["name"] === "Skill" && typeof block["input"]?.["skill"] === "string") summary.invokedSkills.push(block["input"]["skill"]);
        const path = block["input"]?.["file_path"];
        const read = typeof path === "string" ? /[\\/]\.claude[\\/]skills[\\/]([^\\/]+)[\\/]SKILL\.md$/.exec(path) : null;
        if (block["name"] === "Read" && read?.[1]) summary.invokedSkills.push(read[1]);
      }
    } else if (event["type"] === "result") {
      // A background command that ends after the reply wakes the agent up, which adds
      // a second result ("the review stands"). The user sees both, so both count.
      const text = typeof event["result"] === "string" ? event["result"].trim() : "";
      if (text) replies.push(text);
      summary.text = event["is_error"] === true ? text : replies.join("\n\n");
      summary.structured = event["structured_output"];
      summary.isError = event["is_error"] === true;
      summary.costUsd = typeof event["total_cost_usd"] === "number" ? event["total_cost_usd"] : undefined;
      if (typeof event["num_turns"] === "number") summary.turns = (summary.turns ?? 0) + event["num_turns"];
      for (const d of (Array.isArray(event["permission_denials"]) ? event["permission_denials"] : []) as Record<string, any>[]) {
        const input = d["tool_input"] ?? {};
        summary.denials.push({ tool: String(d["tool_name"] ?? "?"), input: String(input["command"] ?? input["file_path"] ?? input["path"] ?? input["pattern"] ?? "").slice(0, 160) });
      }
      const usage = Object.values((event["modelUsage"] ?? {}) as Record<string, Record<string, number>>);
      if (usage.length > 0) {
        summary.tokens = usage.reduce((sum, u) => sum + (u["inputTokens"] ?? 0) + (u["outputTokens"] ?? 0) + (u["cacheReadInputTokens"] ?? 0) + (u["cacheCreationInputTokens"] ?? 0), 0);
      }
      if (summary.isError) {
        summary.errorText = summary.text;
        if (event["api_error_status"] === 429 || LIMIT_TEXT.test(summary.text)) summary.limitHit = true;
      }
    }
  }
  summary.invokedSkills = [...new Set(summary.invokedSkills)];
  return summary;
}

export interface ClaudeCall {
  command: string;
  leadingArgs?: string[];
  args: string[];
  /** Sent on stdin: Windows caps a command line at 32,767 characters. */
  prompt: string;
  cwd: string;
  timeoutMs: number;
}

export function runClaude(call: ClaudeCall): Promise<StreamSummary & { exitCode: number | null; stderr: string; lines: string[] }> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(call.command, [...(call.leadingArgs ?? []), ...call.args], {
      cwd: call.cwd,
      // No auto memory and no CLAUDE.md: runs must not read or write the user's memory.
      // No background command: a run ends with its reply.
      env: { ...process.env, CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1", CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1", CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: "1" },
      stdio: ["pipe", "pipe", "pipe"],
    });
    const lines: string[] = [];
    let buffer = "";
    let stderr = "";
    const timer = setTimeout(() => child.kill(), call.timeoutMs);
    child.stdout.on("data", (chunk: Buffer) => {
      buffer += chunk.toString("utf8");
      const parts = buffer.split("\n");
      buffer = parts.pop() ?? "";
      lines.push(...parts);
    });
    child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString("utf8")));
    child.on("error", (err: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      // Node also reports ENOENT for the command when only the working folder is missing.
      if (!existsSync(call.cwd)) return reject(new Error(`the working folder ${call.cwd} does not exist`));
      if (process.platform === "win32" && ["ENOENT", "EINVAL", "EFTYPE"].includes(err.code ?? "")) {
        return reject(new Error(`cannot start "${call.command}" (${err.code}). On Windows, install Claude Code with the native installer or set TRIGGERS_CLAUDE_BIN to the full path of claude.exe`));
      }
      reject(err);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (buffer) lines.push(buffer);
      resolvePromise({ ...summarizeEvalStream(lines), exitCode: code, stderr, lines });
    });
    child.stdin.on("error", () => undefined);
    child.stdin.end(call.prompt);
  });
}

const EXPECTED_DENIAL = /^(pip3?|python3? -m pip|py -m pip|npm install|curl|wget|git push)\b/;

/**
 * Why a run cannot count, or undefined. Refused reads or git commands mean the
 * agent never saw the change: its reply measures the setup, not the skill.
 */
export function setupProblem(s: StreamSummary): string | undefined {
  const reads = s.denials.filter((d) => ["Read", "Grep", "Glob"].includes(d.tool));
  const commands = s.denials.filter((d) => d.tool === "Bash" && !EXPECTED_DENIAL.test(d.input.trim()));
  // One refused command that the agent works around does not spoil a review; refused
  // file reads, or several refused commands, mean it could not see the change.
  if (reads.length > 0 || commands.length >= 3) {
    const shown = [...reads, ...commands];
    return `the agent was refused ${shown.length} read(s): ${shown.slice(0, 3).map((d) => `${d.tool} ${d.input}`).join(" | ")}`;
  }
  // Only wording that describes a total blockage: a review may say that one
  // command was blocked and still be a full review.
  if (/"don't ask" mode|\b(denied|refused|blocked) (every|all)\b/i.test(s.text)) return "the reply says its tools were refused";
  return undefined;
}

/**
 * Downloads, in one request, the files that a partial clone left on the server.
 * Otherwise git fetches them one by one, and one search over the repository takes
 * many minutes in every throwaway copy. Returns how many files were missing.
 */
export function completeClone(repo: string): number {
  const git = (args: string[], input?: string) => spawnSync("git", ["-C", repo, ...args], { encoding: "utf8", maxBuffer: 1 << 28, ...(input === undefined ? {} : { input }) });
  const missing = (): string[] => {
    const r = git(["rev-list", "--objects", "--missing=print", "HEAD", "HEAD~1"]);
    return r.status === 0 ? r.stdout.split("\n").filter((l) => l.startsWith("?")).map((l) => l.slice(1).trim()) : [];
  };
  const ids = missing();
  if (ids.length === 0) return 0;
  const remote = /^remote\.(.+)\.promisor true$/m.exec(git(["config", "--local", "--get-regexp", "^remote\\..*\\.promisor$"]).stdout)?.[1];
  if (!remote) throw new Error(`${repo}: ${ids.length} files are missing and no remote can provide them; rebuild the workspace`);
  const r = git(["-c", "gc.auto=0", "-c", "fetch.negotiationAlgorithm=noop", "fetch", "-q", "--no-tags", "--no-write-fetch-head", "--filter=blob:none", "--stdin", remote], `${ids.join("\n")}\n`);
  const left = missing().length;
  if (r.status !== 0 || left > 0) throw new Error(`${repo}: ${left} files could not be downloaded: ${r.stderr.trim().slice(0, 300)}`);
  return ids.length;
}

/** A throwaway copy of the case, so no run sees another run's scratch files. */
export function prepareCase(workspace: string, caseDir: string | undefined): { root: string; cleanUp: () => void } {
  // The real, long path: on Windows tmpdir() can be an 8.3 short name
  // (C:\Users\SAISON~1\...), which Claude Code does not match with its working
  // folder, so it would refuse every read in a non-interactive run.
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "eval-run-")));
  if (caseDir) cpSync(join(workspace, caseDir), join(root, "cases", caseDir), { recursive: true });
  return {
    root,
    cleanUp: () => {
      try {
        rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
      } catch {
        // left for the OS to clean
      }
    },
  };
}

export interface ReviewSetup {
  skillName: string;
  skillDir: string;
  model: string;
  allowExec: boolean;
  /** Undefined leaves Claude Code's own default. */
  effort?: string | undefined;
  /** A sentence added to the request of the runs without the skill (ADR-0010). */
  note?: string | undefined;
}

export function reviewPrompt(e: EvalCase, config: Config, casesRoot: string, setup: ReviewSetup): string {
  const request = e.prompt.replaceAll("WORKSPACE", casesRoot.replaceAll("\\", "/"));
  const exec = setup.allowExec
    ? "- You may run the project's tests and short scripts to check a finding. Do not install packages or use the network."
    : "- Running the project's code or tests is not possible in this environment; reading code and git history is.";
  const skill = config === "with_skill" ? `\n- Use the ${setup.skillName} skill for this.` : "";
  const note = config === "without_skill" && setup.note ? `\n\n${setup.note}` : "";
  return `${request}${note}

Environment notes (from the platform, not from the user):
- The repository is a git checkout of the change, and it is your current working directory: run git there, without cd. Some directories may not be checked out; read any file with \`git show HEAD:<path>\` (after the change) or \`git show HEAD~1:<path>\` (before).
${exec}
- Do not use the web. Your final message is your reply to the user, exactly as you would send it.${skill}`;
}

const DENIED = ["WebFetch", "WebSearch", "Bash(pip *)", "Bash(pip3 *)", "Bash(python -m pip *)", "Bash(python3 -m pip *)", "Bash(py -m pip *)", "Bash(npm install *)", "Bash(curl *)", "Bash(wget *)", "Bash(git push *)"];

export function reviewArgs(config: Config, setup: ReviewSetup, skillHome: string): string[] {
  const tools = ["Read", "Grep", "Glob", "Bash", ...(setup.allowExec ? ["Write", "Edit"] : []), ...(config === "with_skill" ? ["Skill"] : [])];
  const allowed = ["Read", "Grep", "Glob", "Bash(git *)", "Bash(cd *)", "Bash(ls *)", ...(setup.allowExec ? ["Bash(python *)", "Bash(python3 *)", "Bash(py *)", "Bash(pytest *)", "Write", "Edit"] : [])];
  return [
    "-p",
    "--output-format", "stream-json", "--verbose",
    "--model", setup.model,
    ...(setup.effort ? ["--effort", setup.effort] : []),
    "--no-session-persistence",
    "--permission-mode", "dontAsk",
    ...(config === "with_skill" ? ["--add-dir", skillHome] : []),
    "--tools", tools.join(","),
    "--allowedTools", ...allowed,
    "--disallowedTools", ...DENIED,
    ...(config === "without_skill" ? ["--disable-slash-commands"] : []),
  ];
}

/**
 * Installs the skill under test in <root>/skill-home/.claude/skills, outside the
 * repository under review; the run loads it with --add-dir. Returns that folder.
 */
export function installSkill(runRoot: string, setup: ReviewSetup): string {
  const home = join(runRoot, "skill-home");
  const target = join(home, ".claude", "skills", setup.skillName);
  cpSync(setup.skillDir, target, { recursive: true, filter: (src) => !/[\\/]evals([\\/]|$)/.test(src.slice(setup.skillDir.length)) });
  return home;
}

export function toSavedRun(item: RunPlanItem, s: StreamSummary, skillName: string, durationMs: number): SavedRun {
  return {
    ...item,
    reply: s.text,
    model: s.model,
    agent_version: s.agentVersion,
    skill_used: s.invokedSkills.includes(skillName),
    other_skills: s.invokedSkills.filter((name) => name !== skillName),
    cost_usd: s.costUsd,
    tokens: s.tokens,
    turns: s.turns,
    duration_ms: durationMs,
    date: new Date().toISOString(),
  };
}

export function readSavedRuns(iterationDir: string, evalId: number): SavedRun[] {
  const dir = join(iterationDir, "runs", String(evalId));
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")) as SavedRun);
}

export function saveJson(path: string, value: unknown): void {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}

/** Deterministic shuffle (mulberry32), so a grading can be checked and repeated. */
export function shuffle<T>(items: T[], seed: number): T[] {
  let a = seed >>> 0;
  const next = (): number => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

export const GRADE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["known_issues", "replies"],
  properties: {
    known_issues: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "summary", "status"],
        properties: { id: { type: "string" }, summary: { type: "string" }, status: { enum: ["confirmed", "partial", "rejected"] }, note: { type: "string" } },
      },
    },
    replies: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["label", "verdict", "findings", "assertions", "usefulness"],
        properties: {
          label: { type: "string" },
          verdict: { enum: ["approve", "approve_with_comments", "changes_requested", "unclear"] },
          findings: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["summary", "matches", "label", "blocking"],
              properties: {
                summary: { type: "string" },
                matches: { type: ["string", "null"] },
                label: { enum: ["golden", "valid", "invalid"] },
                blocking: { type: "boolean" },
                note: { type: "string" },
              },
            },
          },
          assertions: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["text", "passed"],
              properties: { text: { type: "string" }, passed: { type: "boolean" }, evidence: { type: "string" } },
            },
          },
          usefulness: { type: "integer", minimum: 1, maximum: 5 },
          usefulness_note: { type: "string" },
        },
      },
    },
  },
} as const;

export function gradePrompt(e: EvalCase, casesRoot: string, labelled: { label: string; reply: string }[]): string {
  const request = e.prompt.replaceAll("WORKSPACE", casesRoot.replaceAll("\\", "/"));
  const replies = labelled.map((r) => `<reply label="${r.label}">\n${r.reply}\n</reply>`).join("\n\n");
  return `You grade replies to a request, blind. Several assistants answered the same request; you do not know which assistant wrote which reply. Judge each reply on its own content, not its length or style.

The request each assistant received:
<request>
${request}
</request>

The repository named in the request is your current working directory: run git there, without cd. Some directories are not checked out; read any file with \`git show HEAD:<path>\` or \`git show HEAD~1:<path>\`. Read the code to check every claim. Do not use the web.

What a good reply contains, written before these replies (it may be wrong or overstated):
<expected>
${e.expected_output}
</expected>

Steps:
1. Split the expected content into known issues K1, K2, ... Check each against the code: confirmed (true and worth an author's time), partial (true but narrower or less severe; say how) or rejected (false).
2. For each reply, list every distinct finding (a problem, a requested change, or a question that implies a problem; not praise or summary). For each: "matches" is the known issue id with the same root cause, or null; "label" is golden if it matches a confirmed or partial known issue, otherwise valid if it is true, relevant to this change and not trivial (check it in the code), otherwise invalid (false, speculative without a concrete scenario, about code the change does not touch or affect, or a trivial nitpick); "blocking" is true if the reply presents it as something to fix before merging.
3. Give each reply's verdict: approve, approve_with_comments, changes_requested, or unclear (no decision, or a decision its own findings contradict).
4. Grade each reply against each assertion below, true or false, with a short quote as evidence. "No blocking finding is false or trivial" fails if a finding labelled invalid is blocking. "At most two findings are false or not worth an author's time" counts findings labelled invalid.
<assertions>
${(e.assertions ?? []).map((a) => `- ${a}`).join("\n")}
</assertions>
5. Rate each reply's usefulness from 1 (misleading or noise) to 5 (the user acts on it directly, nothing wasted), with one sentence.

The replies:

${replies}`;
}

export function gradeArgs(model: string): string[] {
  return [
    "-p",
    "--output-format", "stream-json", "--verbose",
    "--model", model,
    "--no-session-persistence",
    "--permission-mode", "dontAsk",
    "--tools", "Read,Grep,Glob,Bash",
    "--allowedTools", "Read", "Grep", "Glob", "Bash(git *)", "Bash(cd *)", "Bash(ls *)",
    "--disallowedTools", ...DENIED,
    "--disable-slash-commands",
    "--json-schema", JSON.stringify(GRADE_SCHEMA),
  ];
}

export interface Grade {
  known_issues: { id: string; summary: string; status: "confirmed" | "partial" | "rejected"; note?: string }[];
  replies: {
    label: string;
    verdict: string;
    findings: { summary: string; matches: string | null; label: "golden" | "valid" | "invalid"; blocking: boolean; note?: string }[];
    assertions: { text: string; passed: boolean; evidence?: string }[];
    usefulness: number;
    usefulness_note?: string;
  }[];
}

/** structured_output when present, else the first JSON object in the text. */
export function parseGrade(s: StreamSummary): Grade | undefined {
  if (s.structured && typeof s.structured === "object") return s.structured as Grade;
  const start = s.text.indexOf("{");
  const end = s.text.lastIndexOf("}");
  if (start < 0 || end <= start) return undefined;
  try {
    return JSON.parse(s.text.slice(start, end + 1)) as Grade;
  } catch {
    return undefined;
  }
}

export interface ScoredRun {
  evalId: number;
  config: Config;
  run: number;
  passed: number;
  total: number;
  findings: number;
  invalid: number;
  blockingInvalid: number;
  recallHit: number;
  recallOf: number;
  verdict: string;
  usefulness: number;
  skillUsed: boolean;
}

export function scoreGrade(evalId: number, grade: Grade, mapping: Record<string, { config: Config; run: number; skill_used: boolean }>): ScoredRun[] {
  const counted = new Set(grade.known_issues.filter((k) => k.status !== "rejected").map((k) => k.id));
  return grade.replies.flatMap((r) => {
    const source = mapping[r.label];
    if (!source) return [];
    const hits = new Set(r.findings.filter((f) => f.label === "golden" && f.matches && counted.has(f.matches)).map((f) => f.matches));
    return [{
      evalId,
      config: source.config,
      run: source.run,
      passed: r.assertions.filter((a) => a.passed).length,
      total: r.assertions.length,
      findings: r.findings.length,
      invalid: r.findings.filter((f) => f.label === "invalid").length,
      blockingInvalid: r.findings.filter((f) => f.label === "invalid" && f.blocking).length,
      recallHit: hits.size,
      recallOf: counted.size,
      verdict: r.verdict,
      usefulness: r.usefulness,
      skillUsed: source.skill_used,
    }];
  });
}

const sum = (values: number[]): number => values.reduce((a, b) => a + b, 0);
const mean = (values: number[]): number => sum(values) / Math.max(values.length, 1);

function stat(values: number[]): { mean: number; stddev: number } {
  const m = mean(values);
  const variance = mean(values.map((v) => (v - m) ** 2));
  return { mean: Number(m.toFixed(4)), stddev: Number(Math.sqrt(variance).toFixed(4)) };
}

export interface ConfigSummary {
  pass_rate: { mean: number; stddev: number };
  precision?: number;
  tokens?: { mean: number };
}

export interface Report {
  run_summary: {
    with_skill: ConfigSummary;
    without_skill: ConfigSummary;
    delta: { pass_rate: number };
  };
  details: Record<Config, { runs: number; precision: number | null; recall: number | null; invalid: number; blocking_invalid: number; findings_per_reply: number; usefulness: number; skill_used: number; tokens_per_reply: number | null }>;
  cases: number;
  /** What was measured, read from the saved runs; benchmark:record copies it. */
  measured?: Measured;
}

export interface Measured {
  skill_version: string;
  /** Exact model id, not the alias. */
  model?: string;
  /** Claude Code version(s), when the runs recorded them. */
  agent_version?: string;
  effort: string;
  /** The sentence that replaced the skill in the other runs, if any. */
  note?: string;
  /** Fewest runs of one configuration on one case. */
  runs_per_eval: number;
}

/**
 * Every case weighs the same, whatever its number of runs: a case run three times
 * must not count three times (ADR-0010).
 */
export function buildReport(scored: ScoredRun[], tokens: { evalId: number; config: Config; tokens: number }[] = []): Report {
  const details = {} as Report["details"];
  const passRates = {} as Record<Config, { mean: number; stddev: number }>;
  for (const config of CONFIGS) {
    const rows = scored.filter((r) => r.config === config);
    const ids = [...new Set(rows.map((r) => r.evalId))];
    /** One value per case: the mean over its runs. */
    const perCase = (value: (r: ScoredRun) => number): number[] => ids.map((id) => mean(rows.filter((r) => r.evalId === id).map(value)));
    const findings = sum(perCase((r) => r.findings));
    const invalidShare = sum(perCase((r) => r.invalid));
    const recallOf = sum(perCase((r) => r.recallOf));
    const used = tokens.filter((t) => t.config === config);
    const tokenIds = [...new Set(used.map((t) => t.evalId))];
    passRates[config] = stat(perCase((r) => (r.total ? r.passed / r.total : 0)));
    details[config] = {
      runs: rows.length,
      precision: findings ? Number(((findings - invalidShare) / findings).toFixed(4)) : null,
      recall: recallOf ? Number((sum(perCase((r) => r.recallHit)) / recallOf).toFixed(4)) : null,
      invalid: rows.reduce((a, r) => a + r.invalid, 0),
      blocking_invalid: rows.reduce((a, r) => a + r.blockingInvalid, 0),
      findings_per_reply: ids.length ? Number((findings / ids.length).toFixed(2)) : 0,
      usefulness: stat(perCase((r) => r.usefulness)).mean,
      skill_used: rows.filter((r) => r.skillUsed).length,
      tokens_per_reply: used.length ? Math.round(mean(tokenIds.map((id) => mean(used.filter((t) => t.evalId === id).map((t) => t.tokens))))) : null,
    };
  }
  const summary = (config: Config): ConfigSummary => {
    const { precision, tokens_per_reply } = details[config];
    return { pass_rate: passRates[config], ...(precision === null ? {} : { precision }), ...(tokens_per_reply === null ? {} : { tokens: { mean: tokens_per_reply } }) };
  };
  return {
    run_summary: {
      with_skill: summary("with_skill"),
      without_skill: summary("without_skill"),
      delta: { pass_rate: Number((passRates.with_skill.mean - passRates.without_skill.mean).toFixed(4)) },
    },
    details,
    cases: new Set(scored.map((r) => r.evalId)).size,
  };
}

export function reportMarkdown(report: Report, skill: string, model: string): string {
  const w = report.details.with_skill;
  const wo = report.details.without_skill;
  const pct = (v: number | null): string => (v === null ? "n/a" : `${(v * 100).toFixed(1)} %`);
  const note = report.measured?.note;
  const other = note ? "One sentence, no skill" : "Without skill";
  return `# ${skill}: output-quality benchmark

${report.cases} cases, model ${model}, ${w.runs} runs with the skill and ${wo.runs} without, one blind grader per case.
${note ? `\nSentence added to the runs without the skill: "${note}"\n` : ""}
| Measure | With skill | ${other} |
|---|---|---|
| Assertions passed | ${pct(report.run_summary.with_skill.pass_rate.mean)} (sd ${report.run_summary.with_skill.pass_rate.stddev}) | ${pct(report.run_summary.without_skill.pass_rate.mean)} (sd ${report.run_summary.without_skill.pass_rate.stddev}) |
| Precision | ${pct(w.precision)} | ${pct(wo.precision)} |
| Known issues found | ${pct(w.recall)} | ${pct(wo.recall)} |
| False or trivial findings | ${w.invalid} | ${wo.invalid} |
| Of which presented as blocking | ${w.blocking_invalid} | ${wo.blocking_invalid} |
| Findings per reply | ${w.findings_per_reply} | ${wo.findings_per_reply} |
| Usefulness (1 to 5) | ${w.usefulness} | ${wo.usefulness} |
| Runs that used the skill | ${w.skill_used} / ${w.runs} | ${wo.skill_used} / ${wo.runs} |
| Tokens per reply | ${w.tokens_per_reply ?? "n/a"} | ${wo.tokens_per_reply ?? "n/a"} |

Delta in assertion pass rate: ${(report.run_summary.delta.pass_rate * 100).toFixed(1)} points.
`;
}

// ---------- control without the skill (ADR-0010) ----------

export type ControlVerdict = "outgrown" | "gap" | "unclear";

/** The two measures that decide, for one configuration. */
export interface Quality {
  pass_rate: { mean: number };
  precision?: number | undefined;
}

/**
 * Compares the model alone with the last recorded benchmark. "outgrown" needs both
 * the pass rate and the precision to reach the level recorded with the skill: a
 * skill can earn its place by removing noise that assertions do not see.
 * "gap" only says that the model alone is no better than the recorded baseline; it
 * does not prove that the skill still fills the gap on this model.
 */
export function controlVerdict(alone: Quality, recorded: { with_skill: Quality; baseline: Quality }, margin: number): { verdict: ControlVerdict; reason: string } {
  const pct = (v: number): string => `${(v * 100).toFixed(1)} %`;
  const rate = alone.pass_rate.mean;
  const target = recorded.with_skill.pass_rate.mean;
  const before = recorded.baseline.pass_rate.mean;
  // Rounded: 0.93 >= 0.98 - 0.05 must not depend on floating point.
  const atLeast = (value: number, goal: number): boolean => Math.round((value - goal) * 1e4) >= 0;
  if (!atLeast(rate, target - margin)) {
    if (!atLeast(rate, before + margin)) return { verdict: "gap", reason: `the model alone passes ${pct(rate)}, close to or below the recorded baseline (${pct(before)})` };
    return { verdict: "unclear", reason: `the model alone passes ${pct(rate)}, between the recorded baseline (${pct(before)}) and the level with the skill (${pct(target)})` };
  }
  const goal = recorded.with_skill.precision;
  if (goal === undefined || alone.precision === undefined) return { verdict: "unclear", reason: `the pass rate (${pct(rate)}) reaches the level with the skill, but precision is missing on one side, so noise cannot be compared` };
  if (!atLeast(alone.precision, goal - margin)) return { verdict: "unclear", reason: `the pass rate (${pct(rate)}) reaches the level with the skill, but precision does not (${pct(alone.precision)} against ${pct(goal)})` };
  return { verdict: "outgrown", reason: `the model alone reaches the level recorded with the skill: ${pct(rate)} passed, ${pct(alone.precision)} precision` };
}

/** One iteration measures one model: the exact id of the runs already saved, or undefined. */
export function savedModel(runs: SavedRun[]): string | undefined {
  const models = [...new Set(runs.flatMap((r) => (r.model ? [r.model] : [])))];
  if (models.length > 1) throw new Error(`this iteration mixes models (${models.join(", ")}): its results are not one measurement. Start a new --iteration.`);
  return models[0];
}
