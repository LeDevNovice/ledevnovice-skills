import { spawn } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { skillsInvokedFromStream, summarizeStream } from "./triggers.ts";
import type { Skill } from "./types.ts";

/** Something that answers one query with a given set of skills installed, and reports which skills it invoked. */
export interface TriggerAgent {
  name: string;
  invokedSkills(query: string, installed: Skill[]): Promise<string[]>;
}

/**
 * Replays recorded answers from a JSON file mapping each query to the skills it
 * invoked. Used for dry runs, for tests, and to re-score a saved run.
 */
export function fakeAgent(fixturePath: string): TriggerAgent {
  const fixture = JSON.parse(readFileSync(fixturePath, "utf8")) as Record<string, string[]>;
  return {
    name: "fake",
    invokedSkills: async (query, installed) => {
      const names = new Set(installed.map((s) => s.dirName));
      return (fixture[query] ?? []).filter((skill) => names.has(skill));
    },
  };
}

const RUN_TIMEOUT_MS = 180_000; // one agent turn that reads a skill rarely needs more than a few seconds; 3 minutes absorbs API latency

/**
 * Runs Claude Code headless in a throwaway project that holds only the skills
 * under test. CLAUDE_CONFIG_DIR points at an empty directory so the user's own
 * skills and plugins cannot answer instead (authenticate with ANTHROPIC_API_KEY).
 * TRIGGERS_CLAUDE_BIN overrides the command, for example the full path of claude.exe.
 * The run stops as soon as a skill is invoked: the trigger is all we measure.
 *
 * A run that cannot be measured throws instead of counting as "not triggered":
 * the agent failed (not signed in, API error), or the skills under test were not
 * loaded. Otherwise a broken setup would read as a skill that never triggers.
 */
export function claudeCodeAgent(command = process.env["TRIGGERS_CLAUDE_BIN"] ?? "claude", leadingArgs: string[] = []): TriggerAgent {
  return {
    name: "claude-code",
    invokedSkills: (query, installed) =>
      new Promise((resolvePromise, reject) => {
        const project = mkdtempSync(join(tmpdir(), "trigger-project-"));
        const config = mkdtempSync(join(tmpdir(), "trigger-config-"));
        mkdirSync(join(project, ".claude", "skills"), { recursive: true });
        for (const skill of installed) cpSync(skill.dir, join(project, ".claude", "skills", skill.dirName), { recursive: true });
        const child = spawn(command, [...leadingArgs, "-p", query, "--output-format", "stream-json", "--verbose", "--max-turns", "2"], {
          cwd: project,
          env: { ...process.env, CLAUDE_CONFIG_DIR: config },
          stdio: ["ignore", "pipe", "pipe"],
        });
        const lines: string[] = [];
        let buffer = "";
        let stderr = "";
        let settled = false;
        // The temporary folders are removed once the child has exited: Windows
        // keeps a process's working folder locked until then. A folder that still
        // cannot be removed is left in the temp directory, never an error.
        let exited = false;
        let cleaned = false;
        const cleanUp = (): void => {
          if (cleaned) return;
          cleaned = true;
          for (const dir of [project, config]) {
            try {
              rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
            } catch {
              // left for the OS to clean
            }
          }
        };
        const finish = (error?: Error, exitCode?: number | null): void => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (exited) cleanUp();
          else child.kill();
          if (error) return reject(error);
          const summary = summarizeStream(lines);
          if (summary.invoked.length > 0) return resolvePromise(summary.invoked);
          if (summary.error) return reject(new Error(`claude reported an error: ${summary.error}`));
          if (exitCode !== undefined && exitCode !== 0) return reject(new Error(`claude exited with code ${exitCode}: ${stderr.trim().slice(0, 300)}`));
          const missing = installed.map((s) => s.dirName).filter((name) => !summary.loaded?.includes(name));
          if (missing.length > 0) return reject(new Error(`skills under test were not loaded by claude: ${missing.join(", ")}`));
          resolvePromise([]);
        };
        const timer = setTimeout(() => finish(new Error(`claude did not answer within ${RUN_TIMEOUT_MS / 1000}s`)), RUN_TIMEOUT_MS);
        child.stdout.on("data", (chunk: Buffer) => {
          buffer += chunk.toString("utf8");
          const parts = buffer.split("\n");
          buffer = parts.pop() ?? "";
          lines.push(...parts);
          if (skillsInvokedFromStream(parts).length > 0) finish();
        });
        child.stderr.on("data", (chunk: Buffer) => {
          stderr += chunk.toString("utf8");
        });
        child.on("error", (err: NodeJS.ErrnoException) => {
          if (child.pid === undefined) exited = true; // never started: nothing holds the folders
          // Without a shell, Windows starts only real executables: the native
          // claude.exe works, the npm shim claude.cmd does not.
          if (process.platform === "win32" && ["ENOENT", "EINVAL", "EFTYPE"].includes(err.code ?? "")) {
            return finish(new Error(`cannot start "${command}" (${err.code}). On Windows, install Claude Code with the native installer or set TRIGGERS_CLAUDE_BIN to the full path of claude.exe`));
          }
          finish(err);
        });
        child.on("close", (code) => {
          exited = true;
          if (buffer) lines.push(buffer);
          finish(undefined, code);
          cleanUp();
        });
      }),
  };
}