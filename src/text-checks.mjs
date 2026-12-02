// What a deterministic gate's text check needs, by kind. The first missing piece is the problem; null when it is whole.

const compiles = (pattern, flags = "") => {
  try {
    new RegExp(pattern, flags);
    return true;
  } catch {
    return false;
  }
};

export function textCheckProblem(c) {
  const isNum = typeof c.value === "number";
  const isWord = typeof c.value === "string";
  switch (c.kind) {
    case "must-include":
    case "must-not-include":
      return isWord ? null : `${c.kind} takes a word`;
    case "max-chars":
    case "max-words":
      return isNum && c.value > 0 ? null : `${c.kind} takes a count`;
    case "matches":
      if (!isWord) return "matches takes a pattern";
      return compiles(c.value, c.flags) ? null : "matches: the pattern does not compile";
    case "sections":
      return Array.isArray(c.value) ? null : "sections takes the list of headings";
    case "per-item": {
      if (!c.item) return "per-item takes the check of each item (item)";
      if (!c.of && !c.field) return "per-item says which items: of: lines, or a list field";
      if (c.of && c.field) return "per-item takes lines or a field, not both";
      if (c.item.kind === "matches" && (typeof c.item.value !== "string" || !compiles(c.item.value, c.item.flags)))
        return "per-item: the pattern does not compile";
      const counts = c.item.kind === "max-chars" || c.item.kind === "max-words";
      if (counts !== (typeof c.item.value === "number")) return `per-item: ${c.item.kind} takes ${counts ? "a count" : "a word"}`;
      return null;
    }
    case "rule": {
      const r = c.rule;
      if (!r) return "rule takes the comparison (rule)";
      if (r.op === "between" && (r.min === undefined || r.max === undefined || r.min > r.max)) return "between takes min ≤ max";
      if (r.op === "at-least" && r.min === undefined) return "at-least takes min";
      if (r.op === "at-most" && r.max === undefined) return "at-most takes max";
      if (r.op === "equals" && r.value === undefined && !r.to) return "equals takes a value or the field it equals (to)";
      if (r.op === "sum-equals" && (!r.field.includes("[]") || (r.value === undefined && !r.to)))
        return "sum-equals sums a list field (lines[].amount) to a value or a field (to)";
      if (r.op === "before" && !r.to) return "before takes the later field (to)";
      return null;
    }
    default:
      return `no text check of kind ${c.kind}`;
  }
}
