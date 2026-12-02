// Judges Capsule files as far as can be done without a workspace: the public schema, the contract's rules, the
// blueprint graph, step policy against the Capsule's own environment, and nested Capsules among the files given.
import { readFileSync } from "node:fs";
import { relative, sep } from "node:path";
import { contractProblems, normalize } from "./contract.mjs";
import { capsuleFiles, idOfFile, readCapsuleText } from "./files.mjs";
import { shapeProblems, vocabulary as bundledVocabulary } from "./schema.mjs";

/** What this validator checks, for its report. */
export const CHECKED_HERE = [
  "the shape, against the public JSON Schema (schema/capsule.v1.json)",
  "the file name is the Capsule's id; ids and task types are unique across the files given and against the built-ins",
  "the contract's rules across fields (one verifier, roles of steps, gates' needs, {{input.*}} and {{project.*}} references, approvals an output needs, runtime pins)",
  "the blueprint graph: every node reachable and reaching an end, no loop on forward edges, every port a node reads left before it, typed ports, independent join branches, fix rounds only where a fail sends work back",
  "each step's network policy against the Capsule's own environment (a step narrows it, never opens it)",
  "nested Capsules found among the files given: the input mapping and its types, the outputs, no cycle, at most 3 levels",
];

/** What only the factory can check: it needs the workspace (the PR check "CodeDaemon / Capsules" and the sync do it). */
export const FACTORY_ONLY = [
  "skills from your workspace's own skill kit (product skills are checked here from a snapshot)",
  "models against your workspace's allowed models (locks.models)",
  "a step's mcp connectors, secrets and network hosts against the workspace's connectors, secrets and web policy",
  "nested Capsules that are not among the files given (resolved in the workspace's catalog), and the Capsules that run a changed one",
  "versions already stored by the workspace (a stored version with other content is refused: raise version)",
  "task types against the workspace's own Capsules",
  "agent-type fit (agent_type, role type) and the retriever lint for join branches",
  "the operation registry for connector destinations, and supply tools added after this snapshot",
];

const where = (path, cwd) => {
  const r = relative(cwd, path);
  return r && !r.startsWith("..") ? r : path;
};

/**
 * Validates the Capsule files under `paths` together (nested steps resolve among them). Returns one result per file
 * and whether all hold. `vocabulary` defaults to the bundled snapshot of the factory's product vocabulary.
 */
export function validatePaths(paths, { cwd = process.cwd(), vocabulary = bundledVocabulary } = {}) {
  const files = capsuleFiles(paths);
  const builtins = vocabulary.builtins ?? [];
  const read = files.map((path) => {
    const text = readFileSync(path, "utf8");
    const file = readCapsuleText(text);
    const shape = file.value ? shapeProblems(file.value) : null;
    const spec = file.value && shape && !shape.length ? normalize(file.value, builtins) : null;
    return { path, file, shape, spec };
  });
  const specs = new Map();
  for (const r of read) if (r.spec && !specs.has(r.spec.id)) specs.set(r.spec.id, r.spec);
  const resolve = (id, version) => {
    const s = specs.get(id);
    return s && (version === null || s.version === version) ? s : undefined;
  };

  const taskTakers = new Map();
  for (const b of builtins) for (const t of b.task_types) taskTakers.set(t, `built-in ${b.id}`);
  const idSeen = new Map();
  const results = [];
  for (const r of read) {
    const name = where(r.path, cwd);
    const out = { file: name, id: null, version: null, errors: [], warnings: [], notes: [] };
    results.push(out);
    const at = (path) => r.file.lineOf(path);
    const err = (path, message) => out.errors.push({ line: at(path), path, message });
    const warn = (path, message) => out.warnings.push({ line: at(path), path, message });
    if (!r.file.value) {
      out.errors.push({ line: r.file.error.line, path: "capsule", message: r.file.error.message });
      continue;
    }
    out.id = typeof r.file.value.id === "string" ? r.file.value.id : null;
    out.version = typeof r.file.value.version === "string" ? r.file.value.version : null;
    if (out.id !== idOfFile(r.path)) err("id", `the file is ${idOfFile(r.path)}.yaml, so its id is ${idOfFile(r.path)} (it says ${out.id ?? "none"})`);
    if (/(^|[/\\])\.codedaemon[/\\]capsules[/\\].+[/\\]/.test(r.path.split(sep).join("/")))
      warn("capsule", "the sync reads only the folder's top level (.codedaemon/capsules/<id>.yaml); this nested file is ignored");
    if (r.shape.length) {
      for (const p of r.shape) err(p.path, p.message);
      continue;
    }
    const c = r.spec;
    // The store's rules that hold for every workspace.
    const builtin = builtins.find((b) => b.id === c.id);
    if (c.origin === "builtin") err("origin", "origin: a workspace's Capsule is `workspace` or a `fork`");
    if (c.origin === "fork") {
      const [fid] = String(c.forked_from ?? "").split("@");
      const source = builtins.find((b) => b.id === fid);
      if (!source) out.notes.push(`forked_from ${c.forked_from} is not a built-in; the factory accepts it only if your workspace stores that Capsule`);
      if (source && fid === c.id && source.version === c.version) err("version", `version: ${c.version} is the built-in's own; a fork takes a version of its own`);
      if (!r.file.value.origin) out.notes.push(`the id ${c.id} is a built-in's, so this file is read as its fork (forked_from ${c.forked_from})`);
    } else if (builtin) err("id", `id: ${c.id} is a built-in's; fork it (leave origin out), or choose another id`);
    if (idSeen.has(c.id)) err("id", `id ${c.id} is also the id of ${idSeen.get(c.id)}`);
    else idSeen.set(c.id, name);
    for (const t of c.task_types) {
      const by = taskTakers.get(t);
      // A fork keeps its built-in's task types.
      if (by && by !== c.id && !(c.origin === "fork" && by === `built-in ${c.id}`)) err("task_types", `task type ${t} is already taken by ${by}`);
      else taskTakers.set(t, c.id);
    }
    const { errors, warnings } = contractProblems(c, vocabulary, {
      self: c,
      resolve,
      unseen: (node, ref) => out.notes.push(`${node} runs ${ref}, which is not among the files checked; the factory checks it against your workspace's catalog`),
    });
    for (const e of errors) err(e.path, e.message);
    for (const w of warnings) warn(w.path, w.message);
    // What this file asks of the workspace, for the person to confirm before the PR check does.
    const needs = new Set();
    for (const s of c.steps) {
      for (const m of s.mcp ?? []) needs.add(`connector "${m}"`);
      for (const k of s.secrets ?? []) needs.add(`secret ${k}`);
    }
    for (const k of c.environment.connectors) needs.add(`connector kind ${k}`);
    if (needs.size) out.notes.push(`needs in the workspace: ${[...needs].join(", ")}`);
  }
  return { ok: results.every((r) => !r.errors.length), files: results };
}
