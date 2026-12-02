#!/usr/bin/env node
// Runs every template, trigger example and invalid fixture through the factory's own validator, from a factory
// checkout: FACTORY_DIR=/path/to/factory npm run check:factory. Maintainers only; nothing here is published.
// With --write-vocabulary it also refreshes schema/vocabulary.json (skills, supply tools, built-in ids …) from it.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const factory = process.env.FACTORY_DIR;
if (!factory) {
  console.error("Set FACTORY_DIR to a checkout of the factory (it must have node_modules installed).");
  process.exit(2);
}
const tsx = join(factory, "node_modules", ".bin", "tsx");
if (!existsSync(tsx)) {
  console.error(`No tsx in ${factory}/node_modules/.bin. Install the factory's dependencies first.`);
  process.exit(2);
}
const here = dirname(fileURLToPath(import.meta.url));
const run = spawnSync(tsx, [join(here, "factory-check.mts"), ...process.argv.slice(2)], {
  stdio: "inherit",
  env: { ...process.env, TEMPLATES_DIR: join(here, "..") },
});
process.exit(run.status ?? 1);
