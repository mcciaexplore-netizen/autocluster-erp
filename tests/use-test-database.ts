/**
 * Runs before every database test file. The app's own code (db/index.ts) and the scripts read DATABASE_URL, so all three variables are set to the checked
 * test database first. A value that is already set is never replaced by .env.local, so its address is not used by any test.
 */
import { testDatabaseUrl } from "./db-guard";

process.env.TEST_DATABASE_URL = process.env.DATABASE_URL = process.env.DATABASE_URL_UNPOOLED = testDatabaseUrl();
