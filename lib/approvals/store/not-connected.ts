import { ApprovalsError } from "../errors";

/**
 * The Approval System's persistence boundary.
 *
 * The original Approval System keeps everything in its own database tables. ERP1 deliberately does not carry that database (no tables, no
 * migrations, no copied schema), so every operation that reads or writes stored data goes through a function in lib/approvals/store/ and
 * that function is NOT CONNECTED: the day a database is wired in, the bodies of those functions are the only places that change.
 *
 * Nothing here pretends to save anything:
 *  - a READ answers with the "nothing stored" value (empty list, null, 0, the original's documented defaults), so every screen can still
 *    be opened and looked at;
 *  - a WRITE is refused with a 503 and this plain message, so nobody ever believes something was saved when it was not.
 *
 * Each store function documents the original (App Hub) query it stands for, so the later implementation has an exact reference.
 */

export const NOT_CONNECTED_MESSAGE =
  "The Approval System's database is not connected yet, so this cannot be saved or loaded. Screens open without data until it is connected.";

/** Thrown by every store write while no database is connected. Shown to the person as it is (HTTP 503). */
export class ApprovalsNotConnectedError extends ApprovalsError {
  constructor(public readonly operation: string) {
    super(NOT_CONNECTED_MESSAGE, 503);
  }
}

/** Whether a database is connected to the Approval System. Always false in this integration stage. */
export function approvalsStoreConnected(): boolean {
  return false;
}

/** A read with no database: the "nothing stored" answer for that read. */
export function notConnectedRead<T>(_operation: string, nothingStored: T): T {
  return nothingStored;
}

/** A write with no database: refused, never faked. */
export function notConnectedWrite(operation: string): never {
  throw new ApprovalsNotConnectedError(operation);
}

/** True for the error a write throws while no database is connected, wherever it was wrapped. */
export const isNotConnected = (e: unknown): e is ApprovalsNotConnectedError => e instanceof ApprovalsNotConnectedError;
