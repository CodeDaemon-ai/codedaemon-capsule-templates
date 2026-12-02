import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const cli = (args, env = {}) =>
  spawnSync(process.execPath, ["bin/codedaemon-capsules.mjs", ...args], { cwd: ROOT, encoding: "utf8", env: { ...process.env, GITHUB_ACTIONS: "", ...env } });

describe("codedaemon-capsules", () => {
  it("validates the templates and says what only the factory checks", () => {
    const r = cli(["validate", "capsules"]);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /0 error\(s\)/);
    assert.match(r.stdout, /Only the factory can check/);
    assert.match(r.stdout, /models against your workspace's allowed models/);
  });
  it("exits 1 on a refused file", () => {
    const r = cli(["validate", "test/fixtures/invalid/no-verifier.yaml"]);
    assert.equal(r.status, 1);
    assert.match(r.stdout, /FAIL {2}test\/fixtures\/invalid\/no-verifier\.yaml/);
    assert.match(r.stdout, /no-verifier\.yaml:\d+ {2}a Capsule takes exactly one verifier/);
  });
  it("prints JSON with --json", () => {
    const r = cli(["validate", "capsules/code", "--json"]);
    const out = JSON.parse(r.stdout);
    assert.equal(out.ok, true);
    assert.equal(out.files.length, 10);
    assert.ok(out.factory_only.length > 0);
  });
  it("annotates lines on GitHub Actions", () => {
    const r = cli(["validate", "test/fixtures/invalid/unknown-input-ref.yaml"], { GITHUB_ACTIONS: "true" });
    assert.match(r.stdout, /::error file=test\/fixtures\/invalid\/unknown-input-ref\.yaml,line=\d+::step write: no input nope/);
  });
  it("refuses an unknown command, option or path", () => {
    assert.equal(cli(["lint"]).status, 2);
    assert.equal(cli(["validate", "--fast"]).status, 2);
    assert.equal(cli(["validate", "no/such/dir"]).status, 2);
  });
});
