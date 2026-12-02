// Reading Capsule files: YAML with line numbers, so every problem can point at the line it is on.
import { readdirSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { isMap, isScalar, isSeq, LineCounter, parseDocument } from "yaml";

/** The collections whose items a path names by a key other than `id`. */
const KEY_OF = { approvals: "at" };

/** The id a file name says: `meeting-brief.yaml` → `meeting-brief`. */
export const idOfFile = (path) => basename(path).replace(/\.ya?ml$/, "");

/** Whether a file name is a Capsule file (YAML, not a `*.cases.yaml`). */
export const isCapsuleName = (name) => /\.ya?ml$/.test(name) && !/\.cases\.ya?ml$/.test(name);

/** Every Capsule file under the paths given (files are taken as they are; folders are walked). */
export function capsuleFiles(paths) {
  const out = [];
  const walk = (p, top) => {
    const st = statSync(p);
    if (st.isDirectory()) {
      for (const n of readdirSync(p).sort()) {
        if (n === "node_modules" || n.startsWith(".git")) continue;
        walk(join(p, n), false);
      }
    } else if (top || isCapsuleName(basename(p))) out.push(p);
  };
  for (const p of paths) walk(p, true);
  return [...new Set(out)];
}

/**
 * One file's text as a plain value, or the YAML's own problem with its line. `lineOf("steps.draft.does")` finds the
 * line a field is on, walking lists by their items' ids (`approvals` by `at`).
 */
export function readCapsuleText(text) {
  const counter = new LineCounter();
  const doc = parseDocument(text, { lineCounter: counter, prettyErrors: false, uniqueKeys: true });
  const lineAt = (offset) => (offset === undefined ? 1 : counter.linePos(offset).line);
  const lineOf = (path) => {
    let node = doc.contents;
    let line = lineAt(node?.range?.[0]);
    if (!path) return line;
    const segs = String(path).split(".");
    for (let i = 0; i < segs.length; i++) {
      const seg = segs[i];
      if (isMap(node)) {
        const pair = node.items.find((p) => isScalar(p.key) && String(p.key.value) === seg);
        if (!pair) break;
        line = lineAt((isScalar(pair.key) ? pair.key : pair.value)?.range?.[0]);
        node = pair.value;
      } else if (isSeq(node)) {
        const key = KEY_OF[segs[i - 1] ?? ""] ?? "id";
        const at = /^\d+$/.test(seg) ? Number(seg) : node.items.findIndex((it) => isMap(it) && String(it.get(key)) === seg);
        const item = at >= 0 ? node.items[at] : undefined;
        if (!item) break;
        line = lineAt(item.range?.[0]);
        node = item;
      } else break;
    }
    return line;
  };
  if (doc.errors.length) {
    const e = doc.errors[0];
    return { value: null, error: { message: `invalid YAML: ${e.message.split("\n")[0]}`, line: e.linePos?.[0]?.line ?? lineAt(e.pos?.[0]) }, lineOf };
  }
  let value;
  try {
    value = doc.toJS({ maxAliasCount: 50 });
  } catch (e) {
    return { value: null, error: { message: `invalid YAML: ${e.message.split("\n")[0]}`, line: 1 }, lineOf };
  }
  if (!value || typeof value !== "object" || Array.isArray(value))
    return { value: null, error: { message: "a Capsule file is a YAML mapping (id, version, name …)", line: 1 }, lineOf };
  return { value, error: null, lineOf };
}
