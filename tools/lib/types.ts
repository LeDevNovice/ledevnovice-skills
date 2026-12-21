export type Severity = "error" | "warning";

export interface Finding {
  /** Rule identifier, documented in docs/authoring.md. */
  rule: string;
  severity: Severity;
  message: string;
  /** Skill name (directory name) the finding is about, if any. */
  skill?: string;
  /** Repository-relative path of the file the finding is about, if any. */
  file?: string;
}

export interface Frontmatter {
  name?: unknown;
  description?: unknown;
  license?: unknown;
  compatibility?: unknown;
  "allowed-tools"?: unknown;
  metadata?: unknown;
  [key: string]: unknown;
}

export interface SkillMetadata {
  version?: string;
  status?: string;
  category?: string;
  "superseded-by"?: string;
}

export interface Skill {
  /** Directory name under skills/. */
  dirName: string;
  /** Absolute path of the skill directory. */
  dir: string;
  /** Repository-relative path of the skill directory, forward slashes. */
  relDir: string;
  /** Raw SKILL.md text, or undefined when the file is missing. */
  raw: string | undefined;
  /** Parsed frontmatter, or undefined when it is missing or unparseable. */
  frontmatter: Frontmatter | undefined;
  /** Why the frontmatter could not be read, if it could not. */
  frontmatterError: string | undefined;
  /** Markdown body after the frontmatter. */
  body: string;
}

export interface Repo {
  root: string;
  skills: Skill[];
}

export interface RuleContext {
  repo: Repo;
  /** Git ref to compare against for change-based rules, if any. */
  base: string | undefined;
}

interface RuleBase {
  id: string;
  /** One-line summary, mirrored in docs/authoring.md. */
  summary: string;
}

/** A rule that looks at one skill at a time. */
export interface SkillRule extends RuleBase {
  scope: "skill";
  check(skill: Skill, ctx: RuleContext): Finding[];
}

/** A rule that looks at the repository as a whole. */
export interface RepoRule extends RuleBase {
  scope: "repo";
  check(ctx: RuleContext): Finding[];
}

export type Rule = SkillRule | RepoRule;
