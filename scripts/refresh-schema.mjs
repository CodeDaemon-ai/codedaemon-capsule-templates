#!/usr/bin/env node
// Refreshes the bundled copy of the public Capsule schema: npm run schema:refresh
// SCHEMA_URL overrides where it is read from (default: the factory's public schema).
import { writeFileSync } from "node:fs";

const url = process.env.SCHEMA_URL ?? "https://app.codedaemon.ai/schemas/capsule.v1.json";
const target = new URL("../schema/capsule.v1.json", import.meta.url);

const res = await fetch(url, { headers: { accept: "application/json" } });
if (!res.ok) {
  console.error(`${url} answered ${res.status}`);
  process.exit(1);
}
let schema;
try {
  schema = await res.json();
} catch {
  console.error(`${url} did not answer JSON`);
  process.exit(1);
}
if (!schema?.$schema?.includes("2020-12") || schema.type !== "object" || !schema.properties?.contract || !schema.properties?.steps) {
  console.error(`${url} is not a Capsule schema (draft 2020-12 with contract and steps)`);
  process.exit(1);
}
writeFileSync(target, `${JSON.stringify(schema, null, 2)}\n`);
console.log(`schema/capsule.v1.json refreshed from ${url} (${schema.$id ?? "no $id"})`);
