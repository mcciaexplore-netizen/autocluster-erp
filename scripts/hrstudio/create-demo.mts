/* eslint-disable */
import { openCloudStore } from "../../lib/hrstudio/server/cloud-store";
import dotenv from "dotenv";
import { resolve } from "node:path";
import { Store } from "../../lib/hrstudio/server/store";
import { createDemoWorkspace } from "../../lib/hrstudio/server/demo";
dotenv.config({ path: ".env.local", quiet: true });
dotenv.config({ path: ".env", quiet: true });
// ERP1: DATABASE_URL is always set (it is ERP1's own database), so a DATABASE_PATH, when given, is used first (the original's local mode).
const store = process.env.DATABASE_PATH
  ? new Store(resolve(process.env.DATABASE_PATH))
  : process.env.DATABASE_URL || process.env.SUPABASE_DB_URL
    ? await openCloudStore()
    : new Store(resolve("var/hrstudio.sqlite"));
try {
  const account = await createDemoWorkspace(store);
  // The random password is displayed once, never saved to a file or the browser bundle.
  console.log(JSON.stringify(account, null, 2));
} catch (error) {
  console.error(error instanceof Error ? error.message : "Demo setup failed.");
  process.exitCode = 1;
} finally {
  await store.close();
}
