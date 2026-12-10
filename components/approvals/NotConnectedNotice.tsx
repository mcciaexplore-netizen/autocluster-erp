import { approvalsStoreConnected } from "@/lib/approvals/store/not-connected";

/**
 * ERP HOST ADDITION (no original equivalent). The Approval System's database is not connected to ERP yet (see lib/approvals/store/), so every
 * screen opens without data and every write is refused. This says so at the top of the module, in the original's notice style, so nobody
 * mistakes an empty screen for "nothing has been requested" or expects a form to save. It disappears by itself once a database is connected.
 */
export function NotConnectedNotice() {
  if (approvalsStoreConnected()) return null;
  return (
    <div role="status" className="apr-notice apr-no-print mb-6" data-testid="approvals-not-connected">
      <b>The Approval System&apos;s database is not connected yet.</b> Its screens open without any data, and nothing you do here can be
      saved until it is connected: forms, decisions and settings will be refused with a message.
    </div>
  );
}
