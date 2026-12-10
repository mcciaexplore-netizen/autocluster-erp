"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { restrictBankAccountAction } from "@/lib/payadv/actions/vendors";

export type AdminVendorBankAccount = {
  id: string;
  bankAccountNo: string;
  bankIfsc: string;
  beneficiaryName: string;
  lastUsedAt: string | null;
  restrictedToEmails: string[] | null;
};

const lastUsed = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });

/**
 * Management of per-account visibility restrictions (`restricted_to_emails`). An account with no
 * restrictions is visible to every submitter (the default); adding one or more emails hides it from
 * everyone else, enforced on the server where the request forms read the accounts. A general
 * capability, not specific to any one vendor.
 */
export function VendorBankAccountsAdmin({ accounts }: { accounts: AdminVendorBankAccount[] }) {
  if (accounts.length === 0) {
    return <p className="text-sm text-muted-foreground">No saved bank accounts on file for this vendor yet.</p>;
  }
  return (
    <div className="flex flex-col gap-4">
      {accounts.map((account) => (
        <AccountRow key={account.id} account={account} />
      ))}
    </div>
  );
}

function AccountRow({ account }: { account: AdminVendorBankAccount }) {
  const router = useRouter();
  const [emails, setEmails] = useState<string[]>(account.restrictedToEmails ?? []);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function save(next: string[]) {
    setSaving(true);
    setError(null);
    try {
      const r = await restrictBankAccountAction(account.id, next);
      if (!r.ok) return void setError(r.message);
      setEmails(r.data.restrictedToEmails);
      router.refresh();
    } catch {
      setError("Could not reach the server. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  function addEmail() {
    const value = draft.trim().toLowerCase();
    if (!value) return;
    if (emails.includes(value)) {
      setDraft("");
      return;
    }
    void save([...emails, value]);
    setDraft("");
  }

  return (
    <div className="rounded-2xl border bg-card p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="text-sm font-medium text-primary">
          A/c ending {account.bankAccountNo.slice(-4)} - {account.beneficiaryName}
        </div>
        <div className="text-xs text-muted-foreground">IFSC {account.bankIfsc}</div>
      </div>
      {account.lastUsedAt ? <div className="mt-1 text-xs text-muted-foreground">Last used {lastUsed.format(new Date(account.lastUsedAt))}</div> : null}

      <div className="mt-3">
        {emails.length === 0 ? (
          <p className="text-xs text-muted-foreground">Visible to everyone. Add an email below to restrict who can see or use this account.</p>
        ) : (
          <>
            <p className="text-xs font-medium text-amber-800">Restricted - only visible to:</p>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {emails.map((email) => (
                <span key={email} className="flex items-center gap-1.5 rounded-full bg-amber-50 px-2.5 py-1 text-xs text-amber-800">
                  {email}
                  <button type="button" onClick={() => void save(emails.filter((e) => e !== email))} disabled={saving} aria-label={`Remove ${email}`} className="font-bold hover:text-amber-950 disabled:opacity-50">
                    ×
                  </button>
                </span>
              ))}
            </div>
          </>
        )}
      </div>

      <div className="mt-3 flex gap-2">
        <input
          type="email"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              addEmail();
            }
          }}
          placeholder="Add an allowed email…"
          aria-label="Add an allowed email"
          className="h-10 flex-1 rounded-xl border border-input bg-card px-3 text-sm"
          disabled={saving}
        />
        <button type="button" onClick={addEmail} disabled={saving || !draft.trim()} className="h-10 rounded-xl border px-3 text-sm font-medium hover:bg-secondary disabled:opacity-50">
          Restrict to this email
        </button>
      </div>
      {error ? <p role="alert" className="mt-2 text-xs text-destructive">{error}</p> : null}
    </div>
  );
}
