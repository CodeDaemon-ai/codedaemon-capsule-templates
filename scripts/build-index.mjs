// The shelf's index: one entry per template, read by CodeDaemon's in-product public shelf (one small file instead of a
// listing of the repository). `node scripts/build-index.mjs` writes index.json; `--check` fails when it is stale.
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";

const root = new URL("..", import.meta.url).pathname;
const entries = [];
for (const shelf of readdirSync(join(root, "capsules")).sort()) {
  for (const file of readdirSync(join(root, "capsules", shelf)).filter((f) => /\.ya?ml$/.test(f)).sort()) {
    const path = `capsules/${shelf}/${file}`;
    const c = parse(readFileSync(join(root, path), "utf8"));
    // The Capsules a step of this one runs: installed before it.
    const needs = [...new Set((c.steps ?? []).map((s) => s.capsule).filter((x) => typeof x === "string").map((x) => x.split("@")[0]))].sort();
    entries.push({ id: c.id, version: c.version, name: c.name, summary: c.summary, kind: c.kind, family: c.family, track: c.track, shelf, path, needs });
  }
}
const text = `${JSON.stringify({ contract: 1, templates: entries }, null, 2)}\n`;
const file = join(root, "index.json");
if (process.argv.includes("--check")) {
  let current = "";
  try {
    current = readFileSync(file, "utf8");
  } catch {}
  if (current !== text) {
    console.error("index.json is stale: run `npm run index`");
    process.exit(1);
  }
  console.log(`index.json is current (${entries.length} templates)`);
} else {
  writeFileSync(file, text);
  console.log(`index.json: ${entries.length} templates`);
}
