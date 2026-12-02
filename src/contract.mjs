// The contract's rules across fields, beyond the JSON Schema's shape, as far as they hold without a workspace.
// `normalize` fills what a file may leave out (the schema's defaults); `contractProblems` returns every rule broken.
import { textCheckProblem } from "./text-checks.mjs";
import { checkWorkflow, laneOf, leavesTheFactory, references, workflowOf } from "./workflow.mjs";

const NPM_NAME = (pin) => pin.slice(0, pin.lastIndexOf("@")).toLowerCase();

/** A copy of a schema-valid Capsule with its defaults filled, as the factory reads it. `builtins` decides `origin`. */
export function normalize(raw, builtins = []) {
  const c = structuredClone(raw);
  c.inputs = c.inputs.map((i) => ({ required: true, description: "", ...i }));
  c.environment = { tools: [], connectors: [], ...c.environment };
  c.workforce = c.workforce.map((r) => ({ skills: [], platform_models: true, ...r }));
  c.gates = c.gates.map((g) => ({ fail_closed: true, ...g }));
  c.joins = (c.joins ?? []).map((j) => ({ wait: "all", ...j }));
  c.approvals = (c.approvals ?? []).map((a) => ({ human_required: false, ...a }));
  c.tags = c.tags ?? [];
  if (c.runtime) {
    const p = c.runtime.packages ?? {};
    c.runtime = { tools: [], skills: [], ...c.runtime, packages: { npm: p.npm ?? [], pypi: p.pypi ?? [] } };
  }
  // A file may leave out its origin: a built-in's id makes it that built-in's fork, any other id the workspace's own.
  if (c.origin === undefined) {
    const builtin = builtins.find((b) => b.id === c.id);
    c.origin = builtin ? "fork" : "workspace";
    if (builtin && c.forked_from === undefined) c.forked_from = `${builtin.id}@${builtin.version}`;
  }
  return c;
}

const hasRuntime = (r) => !!r && (r.packages.npm.length > 0 || r.packages.pypi.length > 0 || r.tools.length > 0 || r.skills.length > 0);

function gateProblem(g) {
  switch (g.type) {
    case "deterministic":
      if (!g.run && !g.check) return "a deterministic gate takes a run or a check";
      return g.check ? textCheckProblem(g.check) : null;
    case "rubric":
      if (!g.criteria?.length) return "a rubric gate takes criteria";
      if (g.threshold === undefined) return "a rubric gate takes a threshold";
      return null;
    case "synthetic-users":
      if (!g.segment) return "a synthetic-users gate takes a segment of the persona library";
      if (g.threshold === undefined) return "a synthetic-users gate takes a threshold";
      return null;
    case "eval-threshold":
      return g.threshold === undefined ? "an eval-threshold gate takes a threshold" : null;
    case "simulation":
      if (!g.segment) return "a simulation gate takes a segment of the persona library";
      if (!g.objective?.length) return "a simulation gate takes the objective metrics that must hold";
      return null;
    default:
      return null;
  }
}

function nestedStepProblem(step, lane) {
  if (step.capsule === undefined) {
    if (step.role === undefined) return "a step names its role, or the Capsule it runs (capsule)";
    if (step.with !== undefined) return "only a step that runs a Capsule maps inputs (with)";
    if (step.retry !== undefined) return "only a step that runs a Capsule takes retry (a gate's retry counts fix rounds)";
    return null;
  }
  if (step.role !== undefined) return "a step that runs a Capsule names no role: the Capsule's own workforce does it";
  if (lane === "code") return "a step runs a Capsule only in work that is not code";
  if (step.route) return "a step that runs a Capsule has no route: its agent is the child Capsule's";
  if (step.leases) return "a step that runs a Capsule leases nothing: the child Capsule's environment does";
  if (step.agent_type) return "a step that runs a Capsule has no agent type of its own";
  if (step.context) return "a step that runs a Capsule hands its inputs over as mapped (with), not distilled";
  for (const f of ["model", "network", "mcp", "secrets", "spawn"])
    if (step[f] !== undefined) return `a step that runs a Capsule has no ${f} of its own: the child Capsule's steps say theirs`;
  return null;
}

/**
 * Every rule of a normalized Capsule that holds without a workspace. `vocab` is the factory's product vocabulary
 * (schema/vocabulary.json); `nesting` resolves the Capsules its steps run among the files checked together.
 * Returns { errors, warnings }, each a list of { path, message }.
 */
export function contractProblems(c, vocab, nesting) {
  const errors = [];
  const warnings = [];
  const err = (path, message) => errors.push({ path, message });
  const warn = (path, message) => warnings.push({ path, message });
  const ofKind = (k) => c.workforce.filter((r) => r.kind === k);
  const lane = laneOf(c);

  if (ofKind("verifier").length !== 1) err("workforce", "a Capsule takes exactly one verifier");
  const nests = c.steps.some((s) => s.capsule !== undefined);
  if (ofKind("executor").length < 1 && !nests) err("workforce", "a Capsule takes at least one executor");
  if (ofKind("planner").length > 1) err("workforce", "a Capsule takes at most one planner");
  for (const [what, list, key] of [
    ["role", c.workforce, "workforce"],
    ["step", c.steps, "steps"],
    ["gate", c.gates, "gates"],
    ["input", c.inputs, "inputs"],
    ["join", c.joins, "joins"],
  ]) {
    const ids = list.map((x) => x.id);
    const twice = ids.find((id, i) => ids.indexOf(id) !== i);
    if (twice) err(`${key}.${twice}`, `each ${what} has one id (${twice} is used twice)`);
  }
  const roles = new Map(c.workforce.map((r) => [r.id, r]));
  for (const s of c.steps) {
    const p = nestedStepProblem(s, lane);
    if (p) err(`steps.${s.id}`, `step ${s.id}: ${p}`);
    if (s.role !== undefined && !roles.has(s.role)) err(`steps.${s.id}.role`, `step ${s.id}: no role ${s.role} in the workforce`);
  }
  if (errors.length) return { errors, warnings }; // the graph needs every step's role
  const verifier = ofKind("verifier")[0];
  if (!c.steps.some((s) => s.capsule !== undefined || roles.get(s.role)?.kind === "executor"))
    err("steps", "a Capsule needs a step an executor does, or a step that runs a Capsule");
  if (!c.steps.some((s) => s.role === verifier.id)) err("steps", "the verifier checks the work in a step of its own");

  const skills = new Set(vocab.skills);
  for (const r of c.workforce)
    for (const k of r.skills)
      if (!skills.has(k)) warn(`workforce.${r.id}.skills`, `role ${r.id}: ${k} is not a product skill; the factory refuses it unless your workspace's skill kit defines it`);
  const models = new Set(vocab.models ?? []);
  for (const r of c.workforce)
    if (r.model && models.size && !models.has(r.model)) warn(`workforce.${r.id}.model`, `role ${r.id}: ${r.model} is not in the product's model catalog`);
  for (const s of c.steps)
    if (s.model && models.size && !models.has(s.model)) warn(`steps.${s.id}.model`, `step ${s.id}: ${s.model} is not in the product's model catalog`);

  for (const s of c.steps) {
    if (s.route && s.next) err(`steps.${s.id}`, `step ${s.id}: a step with a route leaves by its exits, not by next`);
    const ids = s.route?.exits.map((x) => x.id) ?? [];
    if (new Set(ids).size !== ids.length) err(`steps.${s.id}.route`, `step ${s.id}: each exit of a route has one id`);
  }
  for (const j of c.joins) {
    if ((j.merge === "select" || j.merge === "synthesize") && !j.role) err(`joins.${j.id}`, `join ${j.id}: ${j.merge} names the role that does it`);
    if (j.role && !roles.has(j.role)) err(`joins.${j.id}.role`, `join ${j.id}: no role ${j.role} in the workforce`);
    if ((j.merge === "concat" || j.merge === "vote") && j.role) err(`joins.${j.id}`, `join ${j.id}: ${j.merge} is done by the engine, not a role`);
    if (c.steps.filter((s) => s.next?.includes(`join.${j.id}`)).length < 2)
      err(`joins.${j.id}`, `join ${j.id}: a join waits for two branches or more (steps whose next names it)`);
  }
  for (const g of c.gates) {
    const p = gateProblem(g);
    if (p) err(`gates.${g.id}`, `gate ${g.id}: ${p}`);
    if (g.after === undefined) continue;
    const s = c.steps.find((x) => x.id === g.after);
    if (!s) err(`gates.${g.id}.after`, `gate ${g.id}: no step ${g.after} to come after`);
    else if (s.role !== undefined && roles.get(s.role)?.kind === "verifier")
      err(`gates.${g.id}.after`, `gate ${g.id}: a gate comes after a step a planner or an executor does`);
  }
  const inputIds = new Set(c.inputs.map((i) => i.id));
  const texts = [...c.gates.map((g) => [`gates.${g.id}.run`, `gate ${g.id}`, g.run ?? ""]), ...c.steps.map((s) => [`steps.${s.id}.does`, `step ${s.id}`, s.does])];
  for (const [path, where, text] of texts)
    for (const ref of references(text)) {
      if (ref.startsWith("input.") && !inputIds.has(ref.slice(6))) err(path, `${where}: no input ${ref.slice(6)}`);
      if (!ref.startsWith("input.") && !/^project\.[a-z][a-z0-9-]{0,39}$/.test(ref)) err(path, `${where}: {{${ref}}} names neither an input nor a project command`);
    }
  for (const i of c.inputs) {
    if (i.type === "enum" && !i.options) err(`inputs.${i.id}`, `input ${i.id}: an enum takes options`);
    if (i.type !== "enum" && i.options) err(`inputs.${i.id}`, `input ${i.id}: only an enum takes options`);
  }
  const supply = new Set(vocab.supply_tools);
  for (const t of c.environment.tools) if (!supply.has(t)) err("environment.tools", `tool ${t}: supply holds no such tool`);
  for (const s of c.steps) {
    const outside = (s.leases ?? []).find((t) => !c.environment.tools.includes(t));
    if (outside) err(`steps.${s.id}.leases`, `step ${s.id}: leases ${outside}, which the environment does not lease`);
  }
  const env = c.environment;
  if (env.network === "allowlist" && !env.allow?.length) err("environment.allow", "an allowlist network names its hosts");
  if (env.network !== "allowlist" && env.allow) err("environment.allow", "only an allowlist network takes hosts");
  if (env.allow?.includes("*")) err("environment.allow", "an allowlist of every host is an open network: say open");
  if (c.output.destination === "connector") {
    if (!c.output.operation) err("output.operation", "a connector destination names its operation");
    else if (vocab.operations?.length && !vocab.operations.includes(c.output.operation))
      warn("output.operation", `no operation ${c.output.operation} in the registry the factory had (${vocab.operations.join(", ")})`);
  } else if (c.output.operation) err("output.operation", "only a connector destination takes an operation");
  if (leavesTheFactory(c) && !c.approvals.some((a) => a.at === "before-effect")) err("approvals", "an output that leaves the factory needs a before-effect approval");
  if (c.output.destination === "repo-pr" && !c.approvals.some((a) => a.at === "before-merge")) err("approvals", "a pull request needs a before-merge approval");
  const ats = c.approvals.map((a) => a.at);
  if (new Set(ats).size !== ats.length) err("approvals", "one approval per point (at): merge the reasons into one");

  if (hasRuntime(c.runtime)) {
    if (lane === "code") err("runtime", "runtime: a code Capsule installs from its repository; a runtime is for work that is not code");
    if (env.executor === "none") err("runtime", "runtime: environment.executor none runs no box to install in; name the executor the work needs");
    const tools = new Set(vocab.runtime_tools);
    for (const t of c.runtime.tools) if (!tools.has(t)) err("runtime.tools", `runtime.tools: no tool ${t} (the allow-list has ${[...tools].join(", ")})`);
    if (new Set(c.runtime.tools).size !== c.runtime.tools.length) err("runtime.tools", "runtime.tools: each tool once");
    for (const k of c.runtime.skills)
      if (!skills.has(k)) warn("runtime.skills", `runtime.skills: ${k} is not a product skill; the factory refuses it unless your workspace's skill kit defines it`);
    for (const eco of ["npm", "pypi"]) {
      const names = c.runtime.packages[eco].map(NPM_NAME);
      const twice = names.find((n, i) => names.indexOf(n) !== i);
      if (twice) err(`runtime.packages.${eco}`, `runtime.packages.${eco}: ${twice} is pinned twice; a runtime pins one version of each package`);
    }
  }
  if (c.origin === "fork" && !c.forked_from) err("forked_from", "a fork names what it was forked from");
  if (c.origin !== "fork" && c.forked_from) err("forked_from", "only a fork takes forked_from");

  if (errors.length) return { errors, warnings };
  const w = workflowOf(c);
  for (const p of checkWorkflow(
    w,
    c.inputs.map((i) => i.id),
    { environment: env, nesting },
  ))
    err(pathOfProblem(p), `workflow: ${p}`);
  for (const g of c.gates)
    if ((g.retry || g.feedback) && !w.nodes.find((n) => n.id === `gate.${g.id}`)?.retry)
      err(`gates.${g.id}`, `gate ${g.id}: retry and feedback take a fail that sends the work back to a step`);
  return { errors, warnings };
}

/** The field a graph problem is about, from the node it names. */
function pathOfProblem(p) {
  const m = /node (step|gate|join|approval|person|route)\.([a-z0-9-]+)/.exec(p);
  if (!m) return "steps";
  const [, kind, id] = m;
  if (kind === "gate") return `gates.${id}`;
  if (kind === "join") return `joins.${id}`;
  if (kind === "approval") return "approvals";
  return `steps.${id}`;
}
