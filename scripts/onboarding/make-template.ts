/**
 * npm run onboarding:template
 * Writes templates/onboarding/AutoCluster-onboarding.xlsx: the onboarding workbook AutoCluster fills in (see sheets.ts).
 * Touches no database. Run again after changing sheets.ts.
 */
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { buildTemplate } from "./template";

const OUT = resolve(__dirname, "../../templates/onboarding/AutoCluster-onboarding.xlsx");

async function main() {
  const out = process.argv[2] ? resolve(process.argv[2]) : OUT;
  mkdirSync(dirname(out), { recursive: true });
  const wb = await buildTemplate();
  await wb.xlsx.writeFile(out);
  console.log(`Wrote ${out}`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
