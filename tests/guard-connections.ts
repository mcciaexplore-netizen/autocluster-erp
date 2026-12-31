/**
 * Runs before every test file (vitest `setupFiles` of both projects). No test may open a connection to a database that is not a local test database,
 * wherever its address came from: TEST_DATABASE_URL, the app's DATABASE_URL, .env.local (scripts/demo-data.ts reads it), PGHOST or a typed address.
 * The check sits in the driver itself, just before it connects, so a new test file is covered without doing anything.
 */
import { Client } from "pg";
import { testConnectionProblem } from "./db-guard";

type Connect = (this: Client, callback?: (e: Error) => void) => unknown;
const proto = Client.prototype as unknown as { connect: Connect; guarded?: true };

if (!proto.guarded) {
  const connect = proto.connect;
  proto.guarded = true;
  proto.connect = function (callback) {
    const problem = testConnectionProblem(this.host, this.database);
    if (!problem) return connect.call(this, callback);
    const error = new Error(`A test tried to open a database it may not use. ${problem}`);
    if (!callback) return Promise.reject(error);
    process.nextTick(callback, error);
  };
}
