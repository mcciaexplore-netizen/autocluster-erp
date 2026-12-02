/** One test database connection shared by a test file and its mocked "@/db" (vi.mock can't see the file's own variables). */
import { testDb } from "./helpers";

export const { db, pool } = testDb();
