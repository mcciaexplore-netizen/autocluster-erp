import "server-only";
import { resolve } from "node:path";
import { openCloudStore } from "@/lib/hrstudio/server/cloud-store";
import { Store } from "@/lib/hrstudio/server/store";

/**
 * HR Studio's data store, for the code that links ERP1 to HR Studio (lib/hr-link). It is HR Studio's own store layer
 * (lib/hrstudio/server/store.ts): the same class, the same two modes the HR Studio route uses (a local SQLite file when DATABASE_PATH is
 * set, otherwise the Neon "hrstudio" schema), so nothing here knows a file path or writes SQL into HR Studio's tables.
 *
 * When HR Studio's own route has already opened its store in this server process, that very store is used; otherwise one is opened here
 * (HR Studio opens its database lazily, on its first request) and kept for the next call. It never creates the schema or a workspace.
 */
const g = globalThis as unknown as { __hrStudioRuntime?: Promise<{ store: Store }>; __hrLinkStore?: Promise<Store> };

async function open(): Promise<Store> {
  if (g.__hrStudioRuntime) {
    try {
      return (await g.__hrStudioRuntime).store;
    } catch {
      // HR Studio's own start-up failed; try on our own below.
    }
  }
  const env = process.env;
  return env.DATABASE_PATH ? new Store(resolve(env.DATABASE_PATH)) : await openCloudStore();
}

export function hrStudioStore(): Promise<Store> {
  return (g.__hrLinkStore ??= open().catch((error) => {
    g.__hrLinkStore = undefined;
    throw error;
  }));
}
