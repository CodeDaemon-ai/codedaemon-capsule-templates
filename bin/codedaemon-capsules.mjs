#!/usr/bin/env node
// codedaemon-capsules validate [paths…] [--json] [--strict]
import { existsSync } from "node:fs";
import { CHECKED_HERE, FACTORY_ONLY, validatePaths } from "../src/validate.mjs";
import { vocabulary } from "../src/schema.mjs";

const USAGE = `Usage: codedaemon-capsules validate [paths…] [--json] [--strict]

Validates CodeDaemon Capsule files (YAML). Paths may be files or folders; folders are walked.
With no path: .codedaemon/capsules if it exists, else the current folder.

  --json     print the result as JSON
  --strict   treat warnings as errors
`;

const args = process.argv.slice(2);
const [command, ...rest] = args;
if (!command || command === "-h" || command === "--help" || command === "help") {
  process.stdout.write(USAGE);
  process.exit(command ? 0 : 2);
}
if (command !== "validate") {
  process.stderr.write(`Unknown command ${command}.\n\n${USAGE}`);
  process.exit(2);
}
const flags = new Set(rest.filter((a) => a.startsWith("--")));
for (const f of flags)
  if (!["--json", "--strict"].includes(f)) {
    process.stderr.write(`Unknown option ${f}.\n\n${USAGE}`);
    process.exit(2);
  }
let paths = rest.filter((a) => !a.startsWith("--"));
if (!paths.length) paths = [existsSync(".codedaemon/capsules") ? ".codedaemon/capsules" : "."];
const missing = paths.find((p) => !existsSync(p));
if (missing) {
  process.stderr.write(`No such file or folder: ${missing}\n`);
  process.exit(2);
}

const result = validatePaths(paths);
const strict = flags.has("--strict");
const failed = result.files.filter((f) => f.errors.length || (strict && f.warnings.length));

if (flags.has("--json")) {
  process.stdout.write(`${JSON.stringify({ ok: !failed.length, ...result, checked_here: CHECKED_HERE, factory_only: FACTORY_ONLY }, null, 2)}\n`);
  process.exit(failed.length ? 1 : 0);
}

const lines = [];
for (const f of result.files) {
  const bad = f.errors.length || (strict && f.warnings.length);
  lines.push(`${bad ? "FAIL" : "ok  "}  ${f.file}${f.id ? `  (${f.id}@${f.version})` : ""}`);
  for (const e of f.errors) lines.push(`      error   ${f.file}:${e.line}  ${e.message}`);
  for (const w of f.warnings) lines.push(`      warning ${f.file}:${w.line}  ${w.message}`);
  for (const n of f.notes) lines.push(`      note    ${n}`);
  // A GitHub Actions annotation per problem, so a pull request shows it on its line.
  if (process.env.GITHUB_ACTIONS === "true") {
    for (const e of f.errors) lines.push(`::error file=${f.file},line=${e.line}::${e.message}`);
    for (const w of f.warnings) lines.push(`::warning file=${f.file},line=${w.line}::${w.message}`);
  }
}
const errors = result.files.reduce((n, f) => n + f.errors.length, 0);
const warnings = result.files.reduce((n, f) => n + f.warnings.length, 0);
lines.push("");
lines.push(`${result.files.length} file(s), ${errors} error(s), ${warnings} warning(s).`);
lines.push("");
lines.push("Checked here:");
for (const c of CHECKED_HERE) lines.push(`  - ${c}`);
lines.push(`  (product vocabulary snapshot from factory ${vocabulary.factory_commit})`);
lines.push("");
lines.push('Only the factory can check (it needs your workspace; the "CodeDaemon / Capsules" pull request check and the sync do):');
for (const c of FACTORY_ONLY) lines.push(`  - ${c}`);
process.stdout.write(`${lines.join("\n")}\n`);
process.exit(failed.length ? 1 : 0);
