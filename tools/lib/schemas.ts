import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Ajv, type ErrorObject, type ValidateFunction } from "ajv";

const SCHEMA_DIR = join(import.meta.dirname, "..", "..", "schemas");

export type SchemaName = "skill-frontmatter" | "evals" | "trigger-queries" | "benchmark" | "marketplace";

const ajv = new Ajv({ allErrors: true, strict: true });
const cache = new Map<SchemaName, ValidateFunction>();

function validatorFor(name: SchemaName): ValidateFunction {
  let validate = cache.get(name);
  if (!validate) {
    const schema: unknown = JSON.parse(readFileSync(join(SCHEMA_DIR, `${name}.schema.json`), "utf8"));
    validate = ajv.compile(schema as object);
    cache.set(name, validate);
  }
  return validate;
}

function describe(error: ErrorObject): string {
  const where = error.instancePath === "" ? "(root)" : error.instancePath;
  if (error.keyword === "additionalProperties") {
    return `${where}: unexpected field "${String(error.params["additionalProperty"])}"`;
  }
  if (error.keyword === "enum") {
    return `${where}: must be one of ${JSON.stringify(error.params["allowedValues"])}`;
  }
  return `${where}: ${error.message ?? error.keyword}`;
}

/** Raw schema errors, for callers that route errors to different rules. */
export function schemaErrors(name: SchemaName, value: unknown): ErrorObject[] {
  const validate = validatorFor(name);
  if (validate(value)) return [];
  return [...(validate.errors ?? [])];
}

export function describeSchemaError(error: ErrorObject): string {
  return describe(error);
}

/** Validates a value against one of the repository schemas; returns readable error messages. */
export function validateAgainst(name: SchemaName, value: unknown): string[] {
  return schemaErrors(name, value).map(describe);
}
