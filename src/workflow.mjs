// The graph a Capsule's steps and gates make (the blueprint of a run), and the rules it keeps. This reproduces the
// factory's derivation so a file can be judged offline: the order of a run is
//
//   start → [before-run approval] → steps in order → rubric gates → other approvals → end.delivered
//
// with the gates a machine decides placed right after the last step that makes work, a gate with `after` right after
// its step, and a failed gate going back to the last step that made work before it. Ports are typed: a Capsule input
// keeps its input type, everything else a node leaves is an artifact or evidence type.

export const ARTIFACT_TYPES = [
  "pull-request",
  "preview-url",
  "verdict",
  "document",
  "brief",
  "dataset",
  "dashboard",
  "query",
  "message-draft",
  "asset",
  "record-changes",
  "test-suite",
  "persona-set",
  "scorecard",
];
export const EVIDENCE = ["diff", "test-report", "screenshots", "video", "trace", "sources", "query", "scores", "recordings", "before-after", "cost"];
export const FAIL_CARRIES = ["verdict", "prior-output", "earlier-findings"];
export const JOIN_MERGES = ["concat", "select", "vote", "synthesize"];
export const MAX_ROUTE_EXITS = 8;
/** Levels of Capsules nested under the one checked (a run tree is at most four Capsules deep). */
export const MAX_NESTING = 3;

const RUN_LEVEL_EVIDENCE = new Set(["trace", "cost"]);
const MACHINE_GATES = new Set(["deterministic", "synthetic-users", "eval-threshold", "simulation", "sources"]);
const CODE_LANE_KINDS = new Set(["build", "check", "preview"]);
/** The failure ladder's default when a gate does not say: one fix round, then a person. */
const ENGINE_RETRY = { max: 1, then: "person" };

export const START = "start";
export const DELIVERED = "end.delivered";
export const STOPPED = "end.stopped";
const stepNode = (id) => `step.${id}`;
const gateNode = (id) => `gate.${id}`;
const approvalNode = (at) => `approval.${at}`;
const personNode = (step) => `person.${step}`;
const routeNode = (step) => `route.${step}`;
const joinNode = (id) => `join.${id}`;

/** code for a Capsule that changes, checks or previews code; pack for every other kind of work. */
export const laneOf = (c) => (CODE_LANE_KINDS.has(c.kind) ? "code" : "pack");

/** An effect outside the factory: a tenant's system, or a record change. */
export const leavesTheFactory = (c) => c.output.destination === "connector" || c.kind === "operate" || c.output.artifact === "record-changes";

/** The `{{…}}` references of a text. */
export const references = (text) => [...String(text ?? "").matchAll(/\{\{\s*([^}\s]+)\s*\}\}/g)].map((m) => m[1]);

export const parseNestedRef = (ref) => {
  const [id, version] = ref.split("@");
  return { id, version: version ?? null };
};

/** Edges a run moves forward on. */
const goesOn = (e) => e.on === "next" || e.on === "pass" || e.on === "route" || e.on === "else";

/** The graph of a normalized Capsule: nodes (with typed input and output ports) and edges. */
export function workflowOf(c) {
  const roles = new Map(c.workforce.map((r) => [r.id, r]));
  const kindOf = (s) => (s.capsule !== undefined ? "executor" : roles.get(s.role)?.kind);
  const inputType = (id) => c.inputs.find((i) => i.id === id)?.type ?? "text";
  const artifact = c.output.artifact;
  const evidence = c.output.evidence.filter((e) => !RUN_LEVEL_EVIDENCE.has(e));
  const stepEvidence = evidence.filter((e) => e !== "scores");
  const kinds = c.steps.map(kindOf);
  const lastExecutor = kinds.lastIndexOf("executor");
  const lastVerifier = kinds.lastIndexOf("verifier");
  const required = c.inputs.filter((i) => i.required).map((i) => i.id);

  const cheapFirst = (gates) => [...gates.filter((g) => MACHINE_GATES.has(g.type)), ...gates.filter((g) => !MACHINE_GATES.has(g.type))];
  const atEnd = c.gates.filter((g) => g.after === undefined);
  const machine = atEnd.filter((g) => MACHINE_GATES.has(g.type) && g.type !== "eval-threshold");
  const rubric = cheapFirst(atEnd.filter((g) => !machine.includes(g)));
  const gateOut = (g) => ({ name: gateNode(g.id), type: g.threshold !== undefined ? "scores" : "verdict" });

  const made = c.inputs.map((i) => ({ name: `input.${i.id}`, type: i.type }));
  const has = (name) => made.some((p) => p.name === name);
  const leave = (ports) => {
    for (const p of ports) if (!has(p.name)) made.push(p);
  };
  const read = (names) => [...new Set(names)].flatMap((n) => made.find((p) => p.name === n) ?? []);
  const named = (names) => names.map((n) => made.find((p) => p.name === n) ?? { name: n, type: "unknown" });

  const nodes = [{ id: START, type: "start", label: "Start", inputs: [], outputs: [...made] }];
  const chain = [START];
  const fails = [];
  const asked = new Map();
  let fixAt = null;

  const approval = (a) => {
    const id = approvalNode(a.at);
    const reads = a.at === "before-run" ? required.map((i) => `input.${i}`) : ["output", ...evidence, ...c.gates.map((g) => gateNode(g.id))];
    nodes.push({ id, type: "decision", label: a.why, decides: a.human_required ? "person" : "policy", inputs: read(reads), outputs: [{ name: id, type: "verdict" }] });
    leave([{ name: id, type: "verdict" }]);
    chain.push(id);
    fails.push({ from: id, to: STOPPED });
  };

  const gate = (g, checked) => {
    const id = gateNode(g.id);
    const inputs = checked
      ? read(checked.outputs.map((p) => p.name))
      : read(["output", ...stepEvidence, ...(g.type === "rubric" || g.type === "eval-threshold" ? ["review", "scores"] : [])]);
    const back = g.on_fail ?? (checked ? checked.id : fixAt) ?? STOPPED;
    const retry = back.startsWith("step.") ? { ...(g.retry ?? ENGINE_RETRY) } : undefined;
    nodes.push({
      id,
      type: "decision",
      label: g.proves,
      decides: g.type === "rubric" ? "rubric" : g.type === "synthetic-users" || g.type === "simulation" ? "synthetic-users" : "deterministic",
      ...(retry ? { retry } : {}),
      inputs,
      outputs: [gateOut(g)],
    });
    leave([gateOut(g)]);
    chain.push(id);
    if (!retry) {
      fails.push({ from: id, to: back });
      return;
    }
    const spent = () => {
      if (retry.then === "stop") return STOPPED;
      if (retry.then !== "person") return retry.then;
      asked.set(back, [...(asked.get(back) ?? []), id]);
      return personNode(back.slice("step.".length));
    };
    if (retry.max === 0) fails.push({ from: id, to: spent() });
    else {
      fails.push({ from: id, to: back });
      fails.push({ from: id, to: spent(), on: "cap" });
    }
  };

  for (const a of c.approvals.filter((a) => a.at === "before-run")) approval(a);

  const lastInto = new Map(c.joins.map((j) => [j.id, c.steps.map((s) => !!s.next?.includes(joinNode(j.id))).lastIndexOf(true)]));
  const routes = new Map();
  const joinNext = new Map();
  const addJoin = (j) => {
    const jid = joinNode(j.id);
    const branches = c.steps.filter((b) => b.next?.includes(jid)).map((b) => stepNode(b.id));
    nodes.push({
      id: jid,
      type: "join",
      label: j.label ?? `${j.merge} the branches`,
      merge: j.merge,
      ...(j.role ? { agent: { role: j.role, kind: roles.get(j.role)?.kind } } : {}),
      inputs: read(branches.flatMap((b) => nodes.find((n) => n.id === b)?.outputs.map((p) => p.name) ?? [])),
      outputs: [{ name: jid, type: artifact }],
    });
    leave([{ name: jid, type: artifact }]);
    chain.push(jid);
    if (j.next) joinNext.set(jid, j.next);
  };

  c.steps.forEach((s, i) => {
    const id = stepNode(s.id);
    if (s.capsule !== undefined) {
      const ref = parseNestedRef(s.capsule);
      const outputs = s.outputs ?? [{ name: i === lastExecutor ? "output" : "draft", type: artifact }];
      nodes.push({
        id,
        type: "task",
        label: s.label ?? s.does,
        nest: { capsule: ref.id, version: ref.version, with: { ...(s.with ?? {}) } },
        inputs: named([...new Set([...(s.inputs ?? []), ...Object.values(s.with ?? {})])]),
        outputs,
      });
      leave(outputs);
      chain.push(id);
      fixAt = id;
    } else {
      const role = roles.get(s.role);
      const referenced = references(s.does).filter((r) => r.startsWith("input."));
      const derivedIn = [
        ...(i === 0 ? required.map((r) => `input.${r}`) : []),
        ...referenced,
        ...(role.kind === "planner" ? [] : ["plan"]),
        ...(role.kind === "executor" ? ["draft"] : []),
        ...(role.kind === "verifier" ? [has("output") ? "output" : "draft", ...stepEvidence, ...machine.map((g) => gateNode(g.id)), "review"] : []),
      ];
      const derivedOut =
        role.kind === "planner"
          ? [{ name: "plan", type: "document" }]
          : role.kind === "executor"
            ? i === lastExecutor
              ? [{ name: "output", type: artifact }, ...stepEvidence.map((e) => ({ name: e, type: e }))]
              : [{ name: "draft", type: artifact }]
            : [{ name: "review", type: "verdict" }, ...(i === lastVerifier && evidence.includes("scores") ? [{ name: "scores", type: "scores" }] : [])];
      const outputs = s.outputs ?? derivedOut;
      nodes.push({
        id,
        type: "task",
        label: s.label ?? s.does,
        agent: { role: role.id, kind: role.kind },
        ...(policyOf(s) ? { policy: policyOf(s) } : {}),
        inputs: s.inputs ? named(s.inputs) : read(derivedIn),
        outputs,
      });
      leave(outputs);
      chain.push(id);
      if (role.kind === "executor") fixAt = id;
    }
    for (const g of cheapFirst(c.gates.filter((g) => g.after === s.id))) gate(g, { id, outputs: nodes.find((n) => n.id === id).outputs });
    if (i === lastExecutor) machine.forEach((g) => gate(g));
    if (s.route) {
      const rid = routeNode(s.id);
      routes.set(rid, s.route);
      nodes.push({
        id: rid,
        type: "route",
        label: "Which way?",
        decides: "agent",
        agent: { role: s.role, kind: roles.get(s.role)?.kind },
        inputs: read(nodes.find((n) => n.id === id).outputs.map((p) => p.name)),
        outputs: [{ name: rid, type: "verdict" }],
      });
      leave([{ name: rid, type: "verdict" }]);
      chain.push(rid);
    }
    for (const j of c.joins.filter((j) => lastInto.get(j.id) === i)) addJoin(j);
  });
  rubric.forEach((g) => gate(g));
  for (const a of c.approvals.filter((a) => a.at !== "before-run")) approval(a);

  nodes.push({ id: DELIVERED, type: "end", label: "Deliver", inputs: read(["output", ...evidence]), outputs: [] });
  chain.push(DELIVERED);

  for (const [step, gates] of asked) {
    const id = personNode(step.slice("step.".length));
    const task = nodes.find((n) => n.id === step) ?? { outputs: [] };
    nodes.push({
      id,
      type: "decision",
      label: "Send it back with a note, or stop?",
      decides: "person",
      inputs: [...task.outputs, ...gates.flatMap((g) => nodes.find((n) => n.id === g).outputs)],
      outputs: [{ name: id, type: "verdict" }],
    });
    fails.push({ from: id, to: STOPPED });
  }

  const byId = new Map(nodes.map((n) => [n.id, n]));
  const steps = new Map(c.steps.map((s) => [stepNode(s.id), s]));
  const gates = new Map(c.gates.map((g) => [gateNode(g.id), g]));
  const targets = new Set();
  const edges = [];
  const edge = (from, to, on, exit) => {
    edges.push({ from, to, on, ...(exit ? { exit } : {}) });
    targets.add(to);
  };
  chain.slice(0, -1).forEach((from, i) => {
    const node = byId.get(from);
    const follows = chain[i + 1];
    const route = routes.get(from);
    if (route) {
      for (const x of route.exits) edge(from, x.to, "route", x.id);
      edge(from, route.else, "else");
      return;
    }
    if (node.type === "join") {
      edge(from, joinNext.get(from) ?? follows, "next");
      return;
    }
    const explicit = node.type === "task" ? steps.get(from)?.next : undefined;
    if (explicit?.length) for (const to of explicit) edge(from, to, "next");
    else edge(from, gates.get(from)?.on_pass ?? follows, node.type === "decision" ? "pass" : "next");
  });
  for (const f of fails) edge(f.from, f.to, f.on ?? "fail");
  for (const step of asked.keys()) edge(personNode(step.slice("step.".length)), step, "pass");

  if (targets.has(STOPPED)) nodes.push({ id: STOPPED, type: "end", label: "Stop", inputs: [], outputs: [] });
  return { nodes, edges };
}

function policyOf(s) {
  const p = {};
  for (const f of ["model", "network", "mcp", "secrets", "spawn"]) if (s[f] !== undefined) p[f] = s[f];
  return Object.keys(p).length ? p : undefined;
}

/** A host within a domain list (the domain itself or a subdomain). */
export const hostIn = (host, list) => {
  const h = host.toLowerCase().replace(/\.$/, "");
  return list.some((d) => {
    const x = d.toLowerCase().replace(/^\*\./, "");
    return h === x || h.endsWith(`.${x}`);
  });
};

/**
 * The rules a graph keeps: one start, an end, each node's ways out, every node reachable and reaching an end, no loop
 * on forward edges, every input left before the node that reads it, typed ports, independent branches of a join; then
 * each step's own policy against the Capsule's environment, and (with `nesting`) the Capsules its steps run.
 */
export function checkWorkflow(w, capsuleInputs, { environment, nesting } = {}) {
  const problems = [];
  const portTypes = new Set([...ARTIFACT_TYPES, ...EVIDENCE]);
  const byId = new Map();
  for (const n of w.nodes) {
    if (byId.has(n.id)) problems.push(`node ${n.id}: each node has one id`);
    byId.set(n.id, n);
  }
  const starts = w.nodes.filter((n) => n.type === "start");
  if (starts.length !== 1) problems.push(`a workflow has exactly one start (it has ${starts.length})`);
  if (!w.nodes.some((n) => n.type === "end")) problems.push("a workflow has at least one end");

  const out = new Map();
  const into = new Map();
  for (const e of w.edges) {
    if (!byId.has(e.from)) problems.push(`edge ${e.from} → ${e.to}: no node ${e.from}`);
    if (!byId.has(e.to)) problems.push(`edge ${e.from} → ${e.to}: no node ${e.to}`);
    if (!byId.has(e.from) || !byId.has(e.to)) continue;
    out.set(e.from, [...(out.get(e.from) ?? []), e]);
    into.set(e.to, [...(into.get(e.to) ?? []), e]);
  }
  if (w.edges.some((e) => !byId.has(e.from) || !byId.has(e.to))) return problems;

  for (const n of w.nodes) {
    const ways = out.get(n.id) ?? [];
    if (n.type === "task" && !n.agent && !n.nest) problems.push(`node ${n.id}: a task names its agent, or the Capsule it runs`);
    if (n.type === "end") {
      if (ways.length) problems.push(`node ${n.id}: an end has no way out`);
      continue;
    }
    if (n.type === "route") {
      const exits = ways.filter((e) => e.on === "route");
      if (exits.length < 1 || exits.length > MAX_ROUTE_EXITS) problems.push(`node ${n.id}: a route has one to ${MAX_ROUTE_EXITS} exits`);
      if (ways.filter((e) => e.on === "else").length !== 1) problems.push(`node ${n.id}: a route has exactly one else`);
      continue;
    }
    if (n.type === "join") {
      if (!JOIN_MERGES.includes(n.merge)) problems.push(`node ${n.id}: a join says how it merges (${JOIN_MERGES.join(", ")})`);
      if ((into.get(n.id) ?? []).filter(goesOn).length < 2) problems.push(`node ${n.id}: a join waits for two branches or more`);
      if (ways.length !== 1 || ways[0].on !== "next") problems.push(`node ${n.id}: a join leaves by one next edge`);
      continue;
    }
    if (n.type === "decision") {
      for (const on of ["pass", "fail"]) if (ways.filter((e) => e.on === on).length !== 1) problems.push(`node ${n.id}: a decision has exactly one ${on} edge`);
      const caps = ways.filter((e) => e.on === "cap").length;
      if (caps > 1) problems.push(`node ${n.id}: a decision has at most one cap edge`);
      if (caps && !(n.retry && n.retry.max > 0)) problems.push(`node ${n.id}: only a decision with fix rounds to spend has a cap edge`);
    } else {
      if (!ways.length) problems.push(`node ${n.id}: no way out`);
      if (ways.some((e) => e.on !== "next")) problems.push(`node ${n.id}: only a decision passes or fails`);
    }
  }

  const walk = (from, next) => {
    const seen = new Set(from);
    const queue = [...from];
    while (queue.length) {
      for (const to of next(queue.shift())) {
        if (seen.has(to)) continue;
        seen.add(to);
        queue.push(to);
      }
    }
    return seen;
  };
  if (starts[0]) {
    const reached = walk([starts[0].id], (id) => (out.get(id) ?? []).map((e) => e.to));
    for (const n of w.nodes) if (!reached.has(n.id)) problems.push(`node ${n.id}: not reachable from the start`);
  }
  const ending = walk(
    w.nodes.filter((n) => n.type === "end").map((n) => n.id),
    (id) => (into.get(id) ?? []).map((e) => e.from),
  );
  for (const n of w.nodes) if (!ending.has(n.id)) problems.push(`node ${n.id}: reaches no end`);

  // Forward edges in topological order; a node left over sits on a loop.
  const forward = (id) => (out.get(id) ?? []).filter(goesOn).map((e) => e.to);
  const waiting = new Map(w.nodes.map((n) => [n.id, (into.get(n.id) ?? []).filter(goesOn).length]));
  const order = [];
  const ready = w.nodes.filter((n) => waiting.get(n.id) === 0).map((n) => n.id);
  while (ready.length) {
    const id = ready.shift();
    order.push(id);
    for (const to of forward(id)) {
      waiting.set(to, waiting.get(to) - 1);
      if (waiting.get(to) === 0) ready.push(to);
    }
  }
  if (order.length !== w.nodes.length) {
    const left = w.nodes.filter((n) => !order.includes(n.id)).map((n) => n.id);
    problems.push(`the next and pass edges hold a loop (${left.join(", ")}): only a fail or a cap edge goes back`);
    return problems;
  }

  const declared = new Set(capsuleInputs.map((i) => `input.${i}`));
  const before = new Map();
  for (const id of order) {
    const mine = before.get(id) ?? new Set();
    before.set(id, mine);
    const after = new Set([...mine, ...byId.get(id).outputs.map((p) => p.name)]);
    for (const to of forward(id)) before.set(to, new Set([...(before.get(to) ?? []), ...after]));
  }
  for (const n of w.nodes) {
    const arrivals = into.get(n.id) ?? [];
    if (n.type === "start" || !arrivals.length || arrivals.some(goesOn)) continue;
    before.set(n.id, new Set(arrivals.flatMap((e) => [...(before.get(e.from) ?? []), ...byId.get(e.from).outputs.map((p) => p.name)])));
  }

  // The branches a join waits for are independent: none reads or leaves what another leaves.
  const ancestors = new Map();
  for (const id of order) {
    const mine = new Set([id]);
    for (const e of (into.get(id) ?? []).filter(goesOn)) for (const a of ancestors.get(e.from) ?? []) mine.add(a);
    ancestors.set(id, mine);
  }
  for (const j of w.nodes.filter((n) => n.type === "join")) {
    const preds = [...new Set((into.get(j.id) ?? []).filter(goesOn).map((e) => e.from))];
    if (preds.length < 2) continue;
    const common = preds.map((p) => ancestors.get(p)).reduce((a, b) => new Set([...a].filter((x) => b.has(x))));
    const branch = new Map(preds.map((p) => [p, [...ancestors.get(p)].filter((x) => !common.has(x)).map((x) => byId.get(x))]));
    const leftBy = (b) => new Set(branch.get(b).flatMap((n) => n.outputs.map((o) => o.name)));
    for (const p of preds)
      for (const q of preds) {
        if (p >= q) continue;
        const [lp, lq] = [leftBy(p), leftBy(q)];
        const crossed =
          branch.get(p).flatMap((n) => n.inputs.filter((i) => lq.has(i.name)).map((i) => i.name))[0] ??
          branch.get(q).flatMap((n) => n.inputs.filter((i) => lp.has(i.name)).map((i) => i.name))[0] ??
          [...lp].find((x) => lq.has(x));
        if (crossed) problems.push(`node ${j.id}: the branches through ${p} and ${q} are not independent (both touch ${crossed})`);
      }
  }

  for (const n of w.nodes) {
    for (const p of n.inputs) {
      if (p.name.startsWith("input.")) {
        if (!declared.has(p.name)) problems.push(`node ${n.id}: ${p.name} is not an input of the Capsule`);
      } else if (!before.get(n.id)?.has(p.name)) problems.push(`node ${n.id}: nothing before it leaves ${p.name}`);
    }
    for (const p of n.outputs)
      if (n.type !== "start" && !portTypes.has(p.type)) problems.push(`node ${n.id}: ${p.name} has no artifact or evidence type (${p.type})`);
  }
  if (environment) problems.push(...policyProblems(w, environment));
  if (nesting) problems.push(...nestingProblems(w, nesting));
  return problems;
}

/**
 * A step's own policy against the Capsule's environment: it narrows the network, never opens it. What it names of the
 * workspace (an allowed model, a connector, a secret, the workspace's web policy) only the factory can check.
 */
function policyProblems(w, env) {
  const problems = [];
  for (const n of w.nodes) {
    const p = n.policy;
    if (!p) continue;
    const at = `node ${n.id}`;
    if (p.network) {
      const { allow, deny } = p.network;
      if (env.network === "closed") problems.push(`${at}: network: the Capsule's network is closed; a step cannot open it`);
      else {
        for (const h of allow ?? []) {
          if (env.network === "allowlist" && !hostIn(h, env.allow ?? []))
            problems.push(`${at}: network.allow: ${h} is not on the Capsule's allowlist (${(env.allow ?? []).join(", ")}); a step only narrows it`);
          if (deny && hostIn(h, deny)) problems.push(`${at}: network: ${h} is both allowed and denied`);
        }
        if (new Set(allow ?? []).size !== (allow ?? []).length || new Set(deny ?? []).size !== (deny ?? []).length)
          problems.push(`${at}: network: each host once`);
      }
    }
    if (p.mcp && new Set(p.mcp).size !== p.mcp.length) problems.push(`${at}: mcp: each connector once`);
    if (p.secrets && new Set(p.secrets).size !== p.secrets.length) problems.push(`${at}: secrets: each secret once`);
    if (p.secrets?.length && n.agent?.kind === "verifier") problems.push(`${at}: secrets: a verifier's step reads no secret`);
  }
  return problems;
}

const STRING_LIKE = new Set(["string", "enum", "url", "date", "metric", "segment"]);
const TEXT_LIKE = new Set([...STRING_LIKE, "text", "issue", "objective", "repo", "file"]);

/** Whether a port fits a child Capsule's input: the same type; a text input takes any one value; a string a short one. */
export function portFits(port, inputType) {
  if (!port.name.startsWith("input.")) return inputType === "text";
  if (port.type === inputType) return true;
  if (inputType === "text") return TEXT_LIKE.has(port.type);
  if (inputType === "string") return STRING_LIKE.has(port.type);
  return false;
}

/**
 * The steps that run a Capsule, with `nesting.resolve(id, version)` reading the Capsules this check can see (the
 * other files given). A child it cannot see is reported through `nesting.unseen` (only the factory can check it
 * against the workspace's catalog), not as a problem.
 */
function nestingProblems(w, nesting) {
  const problems = [];
  const name = (ref) => `${ref.id}${ref.version ? `@${ref.version}` : ""}`;
  for (const n of w.nodes) {
    if (!n.nest) continue;
    const ref = { id: n.nest.capsule, version: n.nest.version };
    if (ref.id === nesting.self.id) {
      problems.push(`node ${n.id}: a Capsule never runs itself (${nesting.self.id} → ${nesting.self.id})`);
      continue;
    }
    const child = nesting.resolve(ref.id, ref.version);
    if (!child) {
      nesting.unseen?.(n.id, name(ref));
      continue;
    }
    if (laneOf(child) === "code") problems.push(`node ${n.id}: ${child.id} is code work; a step runs a Capsule of work that is not code`);
    if (leavesTheFactory(child))
      problems.push(`node ${n.id}: ${child.id}'s output leaves the factory; a step runs a Capsule whose work stays in it (the effect is this Capsule's)`);
    const inputs = new Map(child.inputs.map((i) => [i.id, i]));
    for (const [key, port] of Object.entries(n.nest.with)) {
      const input = inputs.get(key);
      if (!input) {
        problems.push(`node ${n.id}: with.${key} is not an input of ${child.id} (it takes ${child.inputs.map((i) => i.id).join(", ")})`);
        continue;
      }
      const p = n.inputs.find((x) => x.name === port);
      if (p && p.type !== "unknown" && !portFits(p, input.type))
        problems.push(`node ${n.id}: with.${key} takes ${port} (${p.type}), which does not fit ${child.id}'s input ${key} (${input.type})`);
    }
    for (const input of child.inputs)
      if (input.required && n.nest.with[input.id] === undefined) problems.push(`node ${n.id}: ${child.id}'s input ${input.id} is required; map it (with.${input.id})`);
    const evidence = new Set(child.output.evidence);
    for (const p of n.outputs)
      if (p.type !== child.output.artifact && !evidence.has(p.type))
        problems.push(
          `node ${n.id}: leaves ${p.name} (${p.type}), which ${child.id} does not deliver (its output is ${child.output.artifact}, its evidence ${child.output.evidence.join(", ")})`,
        );
    const deeper = (spec, path) => {
      for (const s of spec.steps) {
        if (s.capsule === undefined) continue;
        const next = parseNestedRef(s.capsule);
        if (next.id === nesting.self.id || path.includes(next.id)) return `runs itself through ${[...path, next.id].join(" → ")}: a cycle`;
        if (path.length > MAX_NESTING) return `nests ${[...path, next.id].join(" → ")}, ${path.length} levels under ${nesting.self.id}; at most ${MAX_NESTING}`;
        const spec2 = nesting.resolve(next.id, next.version);
        if (!spec2) continue;
        const found = deeper(spec2, [...path, next.id]);
        if (found) return found;
      }
      return null;
    };
    const found = deeper(child, [nesting.self.id, child.id]);
    if (found) problems.push(`node ${n.id}: ${found}`);
  }
  return problems;
}
