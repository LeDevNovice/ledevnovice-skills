/**
 * House policy constants. Every value carries its reason and source, so no
 * number in the rules is a "voodoo constant". Changing one is a rule change:
 * it needs an ADR (docs/adr) and a PR that touches docs/authoring.md.
 */

/** Spec: SKILL.md body should stay under 500 lines (agentskills.io specification, "Progressive disclosure"). */
export const MAX_BODY_LINES = 500;

/**
 * Anthropic best practices: reference files longer than 100 lines should open
 * with a table of contents, so a partial read still shows the file's scope.
 */
export const TOC_REQUIRED_ABOVE_LINES = 100;

/** How far into a long reference file the table of contents heading may appear. */
export const TOC_SEARCH_WINDOW_LINES = 15;

/** Anthropic best-practices checklist: "At least three evaluations created". */
export const MIN_EVAL_CASES = 3;

/**
 * agentskills.io "Optimizing skill descriptions": aim for about 20 trigger
 * queries, roughly half should-trigger and half should-not-trigger.
 */
export const MIN_TRIGGER_QUERIES_FOR_STABLE = 20;

/**
 * Codex lists skills within 2% of the context window, or 8,000 characters when
 * the window is unknown, and shortens descriptions past that. Staying under the
 * fallback keeps every description intact in the most constrained client we know of.
 */
export const LIBRARY_DESCRIPTION_BUDGET_CHARS = 8000;

/**
 * Word-set Jaccard similarity above which two descriptions are flagged as a
 * shadowing risk. Heuristic pre-check only: the trigger eval in library mode is
 * the real test (SkillSeam P3/P4; "More Skills, Worse Agents?").
 */
export const DESCRIPTION_SIMILARITY_WARN = 0.5;

/** agentskills.io: a should-trigger query passes above this trigger rate, a should-not-trigger query below it. */
export const TRIGGER_RATE_THRESHOLD = 0.5;

/** agentskills.io: run each trigger query several times; 3 is the suggested starting point. */
export const DEFAULT_TRIGGER_RUNS = 3;

/**
 * How close the model alone must come to the level recorded with the skill for the
 * control to call the skill outgrown (ADR-0010). House heuristic, not a statistical
 * bound: with about ten cases, a smaller difference is noise.
 */
export const OUTGROWN_MARGIN = 0.05;

/** Entries allowed at the top of a skill directory (ADR-0002, ADR-0008). */
export const ALLOWED_SKILL_ENTRIES: ReadonlySet<string> = new Set([
  "SKILL.md",
  "scripts",
  "references",
  "assets",
  "evals",
]);

/** Directories that may sit next to a skill in skills/ without being a skill. */
export const IGNORED_SKILLS_DIR_ENTRIES: ReadonlySet<string> = new Set([".gitkeep"]);

/** Anthropic: names cannot contain these reserved words. */
export const RESERVED_NAME_WORDS: readonly string[] = ["anthropic", "claude"];

/**
 * Marketplace names Claude Code refuses for third parties (Claude Code
 * marketplace reference, "Reserved names"). Checked so a rename never ships a
 * marketplace nobody can install.
 */
export const RESERVED_MARKETPLACE_NAMES: ReadonlySet<string> = new Set([
  "claude-code-marketplace",
  "claude-code-plugins",
  "claude-plugins-official",
  "anthropic-marketplace",
  "anthropic-plugins",
  "agent-skills",
  "anthropic-agent-skills",
  "life-sciences",
  "knowledge-work-plugins",
  "claude-for-legal",
  "claude-for-financial-services",
  "financial-services-plugins",
  "first-party-plugins",
  "claude-tag-plugins",
  "claude-community",
  "claude-plugins-community",
  "healthcare",
  "anthropic-plugin-directory",
  "claude-plugin-directory",
  "inline",
  "builtin",
  "skills-dir",
  "synced",
  "claude-plugin-test",
]);

/** Placeholder markers left by the template; a committed skill must not contain them. */
export const PLACEHOLDER_PATTERN = /\bTODO\b|\{\{[a-z_]+\}\}/;

/**
 * Commands that pipe a download straight into a shell. A skill that tells an
 * agent to do this hands code execution to whoever controls the URL.
 */
export const PIPE_TO_SHELL_PATTERN =
  /\b(curl|wget|iwr|Invoke-WebRequest)\b[^\n|]*\|\s*(sudo\s+)?(sh|bash|zsh|python3?|node|iex|Invoke-Expression)\b/i;
