#!/usr/bin/env node
/**
 * Scaffolds a new skill from template/, registers it in a bundle and refreshes the catalog.
 *
 *   npm run new -- <name> --category <category> --bundle <bundle> [--description "..."] [--bundle-description "..."]
 *
 * The new skill is experimental and fails SKL-012 until every TODO is replaced,
 * starting with evals/evals.json: evals come before instructions (ADR-0004).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { updateReadme } from "./lib/catalog.ts";
import { RESERVED_NAME_WORDS } from "./lib/policy.ts";
import { loadRepo } from "./lib/skill.ts";

const NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const BUNDLE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

function fail(message: string): never {
  console.error(`✗ ${message}`);
  process.exit(2);
}

function categories(root: string): string[] {
  const schema = JSON.parse(readFileSync(join(root, "schemas", "skill-frontmatter.schema.json"), "utf8")) as {
    properties: { metadata: { properties: { category: { enum: string[] } } } };
  };
  return schema.properties.metadata.properties.category.enum;
}

function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{\{([a-z_]+)\}\}/g, (whole, key: string) => values[key] ?? whole);
}

function title(name: string): string {
  const text = name.replace(/-/g, " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    root: { type: "string", default: process.cwd() },
    category: { type: "string" },
    bundle: { type: "string" },
    description: { type: "string" },
    "bundle-description": { type: "string" },
  },
});

const root = resolve(values.root);
const name = positionals[0];
if (!name) fail("usage: npm run new -- <name> --category <category> --bundle <bundle> [--description \"...\"]");
if (name.length > 64 || !NAME.test(name)) fail(`"${name}" is not a valid skill name (lowercase letters, digits, single hyphens, max 64)`);
const first = name.split("-")[0] ?? "";
if (!(first.length >= 5 && first.endsWith("ing"))) fail(`"${name}" must start with a gerund, e.g. "reviewing-patches" (ADR-0003)`);
for (const word of RESERVED_NAME_WORDS) if (name.split("-").includes(word)) fail(`"${name}" contains the reserved word "${word}"`);

const allowed = categories(root);
if (!values.category || !allowed.includes(values.category)) fail(`--category must be one of: ${allowed.join(", ")}`);
if (!values.bundle || !BUNDLE.test(values.bundle)) fail("--bundle <name> is required (kebab-case); it decides how the skill is installed");

const skillDir = join(root, "skills", name);
if (existsSync(skillDir)) fail(`skills/${name} already exists`);

const marketplacePath = join(root, ".claude-plugin", "marketplace.json");
const marketplace = JSON.parse(readFileSync(marketplacePath, "utf8")) as {
  plugins: { name: string; description: string; source: unknown; strict?: boolean; skills?: string[] }[];
};
let bundle = marketplace.plugins.find((p) => p.name === values.bundle);
if (bundle && bundle.source !== "./") fail(`bundle "${values.bundle}" is an external plugin; pick a local bundle`);
if (!bundle) {
  if (!values["bundle-description"]) fail(`bundle "${values.bundle}" does not exist yet: add --bundle-description "..." to create it`);
  bundle = { name: values.bundle, description: values["bundle-description"], source: "./", strict: false, skills: [] };
  marketplace.plugins.push(bundle);
}
bundle.skills = [...(bundle.skills ?? []), `./skills/${name}`].sort();

const filled = {
  name,
  title: title(name),
  category: values.category,
  // JSON strings are valid YAML double-quoted scalars: any description stays parseable.
  description: JSON.stringify(values.description ?? "TODO: What the skill does, in the third person. Use when [the situations and words that should trigger it]."),
};
mkdirSync(join(skillDir, "evals"), { recursive: true });
writeFileSync(join(skillDir, "SKILL.md"), fill(readFileSync(join(root, "template", "SKILL.md.tmpl"), "utf8"), filled));
writeFileSync(join(skillDir, "evals", "evals.json"), fill(readFileSync(join(root, "template", "evals", "evals.json.tmpl"), "utf8"), filled));
writeFileSync(marketplacePath, `${JSON.stringify(marketplace, null, 2)}\n`);

const readmePath = join(root, "README.md");
const readme = updateReadme(readFileSync(readmePath, "utf8"), loadRepo(root));
if (readme !== undefined) writeFileSync(readmePath, readme);

console.log(`✓ skills/${name} created in bundle "${values.bundle}"
Next:
  1. Fill skills/${name}/evals/evals.json first (realistic prompts), and run them without the skill.
  2. Write SKILL.md: only what the agent gets wrong without it.
  3. npm run check -- --skill ${name}`);
