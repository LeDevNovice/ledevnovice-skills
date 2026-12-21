import type { Finding } from "./types.ts";

export type Format = "text" | "json" | "github";

export function format(findings: Finding[], style: Format): string {
  if (style === "json") return JSON.stringify(findings, null, 2);
  if (style === "github") {
    return findings
      .map((f) => {
        const level = f.severity === "error" ? "error" : "warning";
        const params = [...(f.file ? [`file=${f.file}`] : []), `title=${f.rule}`].join(",");
        return `::${level} ${params}::${f.message.replace(/\n/g, " ")}`;
      })
      .join("\n");
  }
  return findings
    .map((f) => `${f.severity === "error" ? "✗" : "!"} ${f.rule} ${f.file ?? ""}${f.file ? ": " : ""}${f.message}`)
    .join("\n");
}

export interface Outcome {
  errors: number;
  warnings: number;
  exitCode: 0 | 1;
}

/** Errors always fail; warnings fail only in strict mode. */
export function outcome(findings: Finding[], strict: boolean): Outcome {
  const errors = findings.filter((f) => f.severity === "error").length;
  const warnings = findings.length - errors;
  return { errors, warnings, exitCode: errors > 0 || (strict && warnings > 0) ? 1 : 0 };
}
