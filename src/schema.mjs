// The public JSON Schema of a Capsule file (bundled copy of /schemas/capsule.v1.json; `npm run schema:refresh`).
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const Ajv2020 = require("ajv/dist/2020").default;

export const schema = JSON.parse(readFileSync(new URL("../schema/capsule.v1.json", import.meta.url), "utf8"));
export const vocabulary = JSON.parse(readFileSync(new URL("../schema/vocabulary.json", import.meta.url), "utf8"));

const ajv = new Ajv2020({ allErrors: true, strict: false });
const validateShape = ajv.compile(schema);

/**
 * The schema's problems for a value, each with a dotted path that names list items by their id (`steps.draft.does`)
 * when they have one, so the line can be found. Empty when the shape holds.
 */
export function shapeProblems(value) {
  if (validateShape(value)) return [];
  const seen = new Set();
  const out = [];
  for (const e of validateShape.errors ?? []) {
    // `anyOf`/`oneOf` report each branch; the leaf errors say more.
    if (e.keyword === "anyOf" || e.keyword === "oneOf" || e.keyword === "if") continue;
    const segs = e.instancePath.split("/").slice(1).map((s) => s.replace(/~1/g, "/").replace(/~0/g, "~"));
    const named = [];
    let at = value;
    for (const s of segs) {
      if (Array.isArray(at)) {
        const item = at[Number(s)];
        const key = named.at(-1) === "approvals" ? "at" : "id";
        named.push(item && typeof item === "object" && typeof item[key] === "string" ? item[key] : s);
        at = item;
      } else {
        named.push(s);
        at = at?.[s];
      }
    }
    if (e.keyword === "additionalProperties") named.push(e.params.additionalProperty);
    const path = named.join(".") || "capsule";
    const message = describe(e);
    const key = `${path}|${message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ path, message });
  }
  return out;
}

function describe(e) {
  switch (e.keyword) {
    case "additionalProperties":
      return `unknown field ${e.params.additionalProperty}`;
    case "required":
      return `missing ${e.params.missingProperty}`;
    case "enum":
      return `must be one of ${e.params.allowedValues.join(", ")}`;
    case "const":
      return `must be ${JSON.stringify(e.params.allowedValue)}`;
    case "pattern":
      return `does not match ${e.params.pattern}`;
    default:
      return e.message ?? e.keyword;
  }
}
