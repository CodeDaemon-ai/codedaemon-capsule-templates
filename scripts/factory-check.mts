// Loaded by check-against-factory.mjs with the factory's tsx. It imports the factory's own validators by path and
// judges this repository's files the way the repo sync judges a folder (ADR 053), without a database:
// - every template: its file name, the contract and graph (`capsuleErrors`, nested Capsules resolved within the
//   templates, as `withFolder` does), and the store rules that hold for any workspace (no built-in's id, one Capsule
//   per task type against the built-ins and the other templates);
// - every trigger example: the trigger's shape and its config (`NewTrigger`, `CONFIG_OF`) and `checkAgainstCapsule`;
// - every file in test/fixtures/invalid: the factory must refuse it too (our validator refuses each).
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, join, relative } from "node:path";

const F = process.env.FACTORY_DIR!;
const ROOT = process.env.TEMPLATES_DIR!;
process.chdir(F); // the factory reads its catalog and supply from the working directory

const editor = await import(join(F, "src/capsules/editor.ts"));
const catalog = await import(join(F, "src/capsules/catalog.ts"));
const contract = await import(join(F, "src/capsules/contract.ts"));
const skills = await import(join(F, "src/capsules/skills.ts"));
const runtime = await import(join(F, "src/capsules/runtime.ts"));
const repoFiles = await import(join(F, "src/capsules/repo-files.ts"));
const workflow = await import(join(F, "src/capsules/workflow.ts"));
const triggers = await import(join(F, "src/capsule-triggers/config.ts"));
const models = await import(join(F, "src/model-catalog.ts")).catch(() => null);

const sha = (() => {
  try {
    return execFileSync("git", ["-C", F, "rev-parse", "--short", "HEAD"], { encoding: "utf8" }).trim();
  } catch {
    return "unknown";
  }
})();
const builtins = catalog.builtinCatalog();
if (builtins.errors.length) {
  console.error("The factory's own catalog does not load:", builtins.errors);
  process.exit(1);
}

if (process.argv.includes("--write-vocabulary")) {
  const vocabulary = {
    $comment: "Snapshot of the factory's product vocabulary that is not in capsule.v1.json. Refresh: FACTORY_DIR=… npm run vocabulary:refresh",
    factory_commit: sha,
    skills: [...skills.PRODUCT_SKILL_IDS].sort(),
    supply_tools: [...catalog.supplyToolIds()].sort(),
    operations: [...catalog.knownOperations()].sort(),
    runtime_tools: [...runtime.RUNTIME_TOOL_IDS].sort(),
    models: Array.isArray(models?.CLAUDE_CATALOG) ? models.CLAUDE_CATALOG.map((m: { id: string }) => m.id) : [],
    builtins: builtins.items.map((c: { id: string; version: string; task_types: string[] }) => ({ id: c.id, version: c.version, task_types: c.task_types })),
  };
  writeFileSync(join(ROOT, "schema/vocabulary.json"), `${JSON.stringify(vocabulary, null, 2)}\n`);
  console.log(`schema/vocabulary.json written from factory ${sha}`);
}

const yamlFiles = (dir: string): string[] =>
  readdirSync(dir)
    .sort()
    .flatMap((n) => {
      const p = join(dir, n);
      if (statSync(p).isDirectory()) return yamlFiles(p);
      return /\.ya?ml$/.test(n) && !/\.cases\.ya?ml$/.test(n) ? [p] : [];
    });

const templates = yamlFiles(join(ROOT, "capsules"));
const read = templates.map((path) => ({ path, file: repoFiles.readCapsuleFile(readFileSync(path, "utf8")) }));
const specs = new Map<string, any>();
for (const { file } of read) {
  const shape = file.raw ? contract.CapsuleSpec.safeParse(file.raw) : null;
  if (shape?.success) specs.set(shape.data.id, shape.data);
}
const limits = {
  tools: catalog.supplyToolIds(),
  operations: catalog.knownOperations(),
  // ADR 055 `withFolder`: a step may run another file of the folder.
  capsules: (id: string, version: string | null) => {
    const s = specs.get(id);
    return s && (version === null || s.version === version) ? s : undefined;
  },
};

let failed = 0;
const taken = new Map<string, string>();
for (const b of builtins.items) for (const t of b.task_types) taken.set(t, `built-in ${b.id}`);
console.log(`Factory ${sha}: ${builtins.items.length} built-ins. Judging ${templates.length} templates.`);
for (const { path, file } of read) {
  const rel = relative(ROOT, path);
  const problems: string[] = [];
  if (!file.raw) problems.push(file.yamlError.message);
  else {
    const id = file.raw.id;
    if (id !== repoFiles.idOfFile(path)) problems.push(`id ${id} is not the file name ${basename(path)}`);
    if (builtins.items.some((b: { id: string }) => b.id === id)) problems.push(`id ${id} is a built-in's (the file would be a fork)`);
    const checked = editor.capsuleErrors(file.raw, limits);
    if (!checked.ok) for (const e of checked.errors) problems.push(`${e.path}${e.node ? ` [${e.node}]` : ""}: ${e.message}`);
    else {
      if (checked.capsule.origin !== "workspace") problems.push(`origin is ${checked.capsule.origin}`);
      for (const t of checked.capsule.task_types) {
        const by = taken.get(t);
        if (by && by !== id) problems.push(`task type ${t} is already taken by ${by}`);
        else taken.set(t, id);
      }
      const shape = workflow.workflowOf(checked.capsule).shape;
      if (!problems.length) console.log(`  ok    ${rel} (${checked.capsule.kind}, shape ${shape.primary}${shape.also.length ? ` + ${shape.also.join(", ")}` : ""})`);
    }
  }
  if (problems.length) {
    failed++;
    console.log(`  FAIL  ${rel}`);
    for (const p of problems) console.log(`          ${p}`);
  }
}

const triggerDir = join(ROOT, "examples/triggers");
const triggerFiles = readdirSync(triggerDir).filter((n) => n.endsWith(".json")).sort();
console.log(`Judging ${triggerFiles.length} trigger examples.`);
for (const n of triggerFiles) {
  const problems: string[] = [];
  const body = JSON.parse(readFileSync(join(triggerDir, n), "utf8"));
  const t = triggers.NewTrigger.safeParse(body);
  if (!t.success) problems.push(triggers.problemsOf(t.error));
  else {
    const cfg = triggers.CONFIG_OF[t.data.kind].safeParse(t.data.config);
    if (!cfg.success) problems.push(triggers.problemsOf(cfg.error, "config"));
    const [cid, cver] = t.data.capsule.split("@");
    const c = specs.get(cid);
    if (!c) problems.push(`capsule ${t.data.capsule} is not a template`);
    else if (cver && c.version !== cver) problems.push(`capsule ${cid} is at ${c.version}, not ${cver}`);
    else if (cfg.success)
      problems.push(
        ...triggers.checkAgainstCapsule(c, workflow.workflowOf(c), {
          kind: t.data.kind,
          inputs: t.data.inputs,
          map: (cfg.data as { map: Record<string, string> }).map,
          step: triggers.stepOf(t.data.step),
        }),
      );
  }
  if (problems.length) {
    failed++;
    console.log(`  FAIL  examples/triggers/${n}`);
    for (const p of problems) console.log(`          ${p}`);
  } else console.log(`  ok    examples/triggers/${n} (${body.kind} → ${body.capsule})`);
}

// The fixtures: test/fixtures/support must hold, test/fixtures/invalid must each be refused. Nested steps among them
// resolve within the fixtures and the templates (as the validator's tests give them together).
const fixtureFiles = (dir: string) =>
  yamlFiles(join(ROOT, "test/fixtures", dir)).map((path) => ({ path, file: repoFiles.readCapsuleFile(readFileSync(path, "utf8")) }));
const support = fixtureFiles("support");
const invalid = fixtureFiles("invalid");
const local = new Map(specs);
for (const { file } of [...support, ...invalid]) {
  const shape = file.raw ? contract.CapsuleSpec.safeParse(file.raw) : null;
  if (shape?.success) local.set(shape.data.id, shape.data);
}
const fixtureLimits = {
  ...limits,
  capsules: (id: string, version: string | null) => {
    const s = local.get(id);
    return s && (version === null || s.version === version) ? s : undefined;
  },
};
const judge = (file: any) => (file.raw ? editor.capsuleErrors(file.raw, fixtureLimits) : { ok: false, errors: [{ message: file.yamlError.message }] });
console.log(`Judging ${support.length} support fixtures (the factory must accept each).`);
for (const { path, file } of support) {
  const checked = judge(file);
  const rel = relative(ROOT, path);
  if (!checked.ok) {
    failed++;
    console.log(`  FAIL  ${rel}: refused (${checked.errors.map((e: { message: string }) => e.message).join("; ")})`);
  } else console.log(`  ok    ${rel}`);
}
console.log(`Judging ${invalid.length} invalid fixtures (the factory must refuse each).`);
for (const { path, file } of invalid) {
  const checked = judge(file);
  const rel = relative(ROOT, path);
  if (checked.ok) {
    failed++;
    console.log(`  FAIL  ${rel}: the factory accepts it`);
  } else console.log(`  ok    ${rel}: refused (${checked.errors[0].message})`);
}

// The offline validator's graph against the factory's, on every built-in and template: the same nodes, edges and
// ports, so a graph problem reported offline is the one the factory would report.
const mine = await import(join(ROOT, "src/workflow.mjs"));
const sig = (w: any) =>
  JSON.stringify({
    nodes: w.nodes.map((n: any) => `${n.id}|${n.type}|in:${n.inputs.map((p: any) => `${p.name}:${p.type}`).join(",")}|out:${n.outputs.map((p: any) => `${p.name}:${p.type}`).join(",")}`).sort(),
    edges: w.edges.map((e: any) => `${e.from}>${e.to}:${e.on}`).sort(),
  });
const graphs = [...builtins.items, ...specs.values()];
let differ = 0;
for (const c of graphs) {
  if (sig(workflow.workflowOf(c)) !== sig(mine.workflowOf(c))) {
    differ++;
    console.log(`  FAIL  graph of ${c.id} differs between the factory and src/workflow.mjs`);
  }
}
failed += differ;
console.log(`Graphs compared: ${graphs.length} (built-ins and templates), ${differ} differ.`);

console.log(failed ? `\n${failed} file(s) do not hold against the factory's rules.` : "\nEvery file holds against the factory's rules.");
process.exit(failed ? 1 : 0);
