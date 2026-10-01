/**
 * Validate a catalog before publishing it:
 *
 *   node dist/check-catalog.js path/to/catalog.json
 *
 * Exits non-zero and names every broken entry, the same way the store would
 * skip them. Used by the catalog repo's own check on every push.
 */
import { readFileSync } from "node:fs";
import { parseCatalog } from "./catalog.js";

const file = process.argv[2];
if (!file) {
  console.error("Usage: node dist/check-catalog.js <catalog.json>");
  process.exit(2);
}

let doc: unknown;
try {
  doc = JSON.parse(readFileSync(file, "utf8"));
} catch (error) {
  console.error(`${file} is not valid JSON: ${(error as Error).message}`);
  process.exit(1);
}

const { apps, problems } = parseCatalog(doc);
for (const app of apps) console.log(`ok   ${app.id}@${app.version}  ${app.name}`);
for (const p of problems) console.error(`FAIL entry ${p.index}${p.id ? ` (${p.id})` : ""}: ${p.message}`);
console.log(`${apps.length} app(s) valid, ${problems.length} problem(s).`);
process.exit(problems.length ? 1 : 0);
