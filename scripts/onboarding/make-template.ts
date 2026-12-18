/**
 * npm run onboarding:template
 * Writes templates/onboarding/ERPOne-onboarding.xlsx: the generic onboarding workbook a new customer fills in (see sheets.ts).
 * The same workbook is served in the app at Settings > Users > Import from Excel (/api/settings/onboarding-template).
 * Touches no database. Run again after changing sheets.ts.
 */
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { buildTemplate } from "./template";

const OUT = resolve(__dirname, "../../templates/onboarding/ERPOne-onboarding.xlsx");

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
