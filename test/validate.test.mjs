import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { validatePaths } from "../src/validate.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const at = (...p) => join(ROOT, ...p);
const scratch = mkdtempSync(join(tmpdir(), "capsules-test-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

/** Writes files into a fresh folder and validates it with the templates beside it. */
function judge(files, { withTemplates = false } = {}) {
  const dir = mkdtempSync(join(scratch, "case-"));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  return validatePaths(withTemplates ? [dir, at("capsules")] : [dir], { cwd: dir });
}
const template = (name) => readFileSync(at("capsules", name), "utf8");

describe("templates", () => {
  const result = validatePaths([at("capsules")], { cwd: ROOT });
  it("there are about twenty, half business and half code", () => {
    const business = readdirSync(at("capsules/business")).length;
    const code = readdirSync(at("capsules/code")).length;
    assert.ok(business >= 10 && code >= 10, `${business} business, ${code} code`);
  });
  for (const f of result.files)
    it(`${f.file} holds with no warning`, () => {
      assert.deepEqual(f.errors, []);
      assert.deepEqual(f.warnings, []);
    });
  it("use the features: nested steps, a runtime, step policy, a join", () => {
    const all = readdirSync(at("capsules/business")).map((n) => readFileSync(at("capsules/business", n), "utf8"));
    assert.ok(all.filter((t) => /^\s+capsule: /m.test(t)).length >= 2, "two nested steps");
    assert.ok(all.filter((t) => /^runtime:/m.test(t)).length >= 2, "two runtimes");
    assert.ok(all.some((t) => /^joins:/m.test(t)), "a join");
    assert.ok(all.every((t) => /network: (closed|allowlist)/.test(t)), "business work never runs on an open network");
  });
});

describe("invalid fixtures", () => {
  // Each fixture breaks one rule; the factory refuses each too (scripts/check-against-factory.mjs).
  const expected = {
    "join-dependent-branches": "are not independent",
    "nested-cycle-a": "a cycle",
    "nested-cycle-b": "a cycle",
    "nested-in-code": "only in work that is not code",
    "nested-missing-required": "input day is required",
    "nested-port-type": "does not fit fx-dated's input day (date)",
    "nested-too-deep": "at most 3",
    "no-verifier": "exactly one verifier",
    "pr-without-before-merge": "before-merge approval",
    "reads-unmade-port": "nothing before it leaves research",
    "retry-without-redo": "retry and feedback take a fail",
    "runtime-on-code": "a code Capsule installs from its repository",
    "runtime-on-executor-none": "executor none runs no box",
    "runtime-unpinned": "does not match",
    "schema-unknown-field": "unknown field owner",
    "step-host-outside-allowlist": "not on the Capsule's allowlist",
    "step-opens-closed-network": "a step cannot open it",
    "unknown-input-ref": "no input nope",
    "verifier-reads-secret": "a verifier's step reads no secret",
  };
  const result = validatePaths([at("test/fixtures"), at("capsules")], { cwd: ROOT });
  const byName = new Map(result.files.map((f) => [f.file.split("/").pop().replace(/\.yaml$/, ""), f]));
  it("covers every fixture file", () => {
    const names = readdirSync(at("test/fixtures/invalid")).map((n) => n.replace(/\.yaml$/, ""));
    assert.deepEqual(names.sort(), Object.keys(expected).sort());
  });
  for (const [name, message] of Object.entries(expected))
    it(`refuses ${name}`, () => {
      const f = byName.get(name);
      assert.ok(f.errors.some((e) => e.message.includes(message)), JSON.stringify(f.errors));
    });
  it("accepts the support fixtures (three levels of nesting is the most)", () => {
    for (const n of readdirSync(at("test/fixtures/support"))) assert.deepEqual(byName.get(n.replace(/\.yaml$/, "")).errors, [], n);
  });
  it("points each problem at a line of its file", () => {
    const f = byName.get("unknown-input-ref");
    const lines = readFileSync(at("test/fixtures/invalid/unknown-input-ref.yaml"), "utf8").split("\n");
    assert.match(lines[f.errors[0].line - 1], /does: writes about \{\{input\.nope\}\}/);
  });
});

describe("file and folder rules", () => {
  it("refuses a file whose id is not its name", () => {
    const r = judge({ "other-name.yaml": template("business/landing-hero-copy.yaml") });
    assert.match(r.files[0].errors[0].message, /its id is other-name/);
  });
  it("reads a built-in's id as its fork, and refuses the built-in's own version", () => {
    const text = template("business/landing-hero-copy.yaml").replace("id: landing-hero-copy", "id: landing-copy").replace("version: 1.0.0", "version: 1.0.1");
    const r = judge({ "landing-copy.yaml": text });
    assert.ok(r.files[0].notes.some((n) => n.includes("read as its fork")));
    assert.ok(r.files[0].errors.some((e) => e.message.includes("is the built-in's own")));
  });
  it("refuses an own Capsule that takes a built-in's id", () => {
    const text = template("business/landing-hero-copy.yaml").replace("id: landing-hero-copy", "id: bugfix").replace("kind: draft", "kind: draft\norigin: workspace");
    const r = judge({ "bugfix.yaml": text });
    assert.ok(r.files[0].errors.some((e) => e.message.includes("is a built-in's")));
  });
  it("refuses a task type a built-in takes, and one taken twice in the folder", () => {
    const one = template("business/landing-hero-copy.yaml").replace("  - hero-copy", "  - copywriting");
    const r1 = judge({ "landing-hero-copy.yaml": one });
    assert.ok(r1.files[0].errors.some((e) => e.message.includes("task type copywriting is already taken by built-in landing-copy")));
    const two = template("business/landing-hero-copy.yaml").replace("id: landing-hero-copy", "id: hero-again");
    const r2 = judge({ "landing-hero-copy.yaml": template("business/landing-hero-copy.yaml"), "hero-again.yaml": two });
    assert.equal(r2.files.filter((f) => f.errors.some((e) => e.message.includes("task type hero-copy"))).length, 1);
  });
  it("leaves a nested Capsule it cannot see to the factory, with a note", () => {
    const r = judge({ "sales-one-pager.yaml": template("business/sales-one-pager.yaml") });
    assert.deepEqual(r.files[0].errors, []);
    assert.ok(r.files[0].notes.some((n) => n.includes("competitor-brief@1.0.0, which is not among the files checked")));
  });
  it("checks a nested step against its child when the child is given", () => {
    const parent = template("business/sales-one-pager.yaml").replace("our_product: input.product", "our_product: input.competitor\n      focus: input.segment");
    const r = judge({ "sales-one-pager.yaml": parent, "competitor-brief.yaml": template("business/competitor-brief.yaml") });
    const errors = r.files.find((f) => f.id === "sales-one-pager").errors.map((e) => e.message);
    assert.ok(errors.some((m) => m.includes("with.focus takes input.segment (text), which does not fit competitor-brief's input focus (enum)")), errors.join("\n"));
  });
  it("reports invalid YAML with its line", () => {
    const r = judge({ "broken.yaml": "id: broken\nsteps:\n  - id: a\n   role: b\n" });
    assert.match(r.files[0].errors[0].message, /invalid YAML/);
    assert.ok(r.files[0].errors[0].line >= 3);
  });
  it("warns about a skill the product does not have, which only a workspace kit could define", () => {
    const r = judge({ "landing-hero-copy.yaml": template("business/landing-hero-copy.yaml").replace("skills: [operator, strategist]", "skills: [operator, house-voice]") });
    assert.deepEqual(r.files[0].errors, []);
    assert.ok(r.files[0].warnings.some((w) => w.message.includes("house-voice is not a product skill")));
  });
});

describe("trigger examples", () => {
  const specs = new Map(validatePaths([at("capsules")], { cwd: ROOT }).files.map((f) => [f.id, f]));
  for (const n of readdirSync(at("examples/triggers")).filter((x) => x.endsWith(".json")))
    it(`${n} names a template and only its inputs`, () => {
      const t = JSON.parse(readFileSync(at("examples/triggers", n), "utf8"));
      const [id, version] = t.capsule.split("@");
      assert.ok(specs.has(id), `no template ${id}`);
      if (version) assert.equal(specs.get(id).version, version);
      const file = readdirSync(at("capsules"), { recursive: true }).find((p) => p.endsWith(`${id}.yaml`));
      const text = readFileSync(at("capsules", file), "utf8");
      for (const key of [...Object.keys(t.inputs), ...Object.keys(t.config.map ?? {})]) assert.match(text, new RegExp(`- id: ${key}\\n`), key);
    });
});
