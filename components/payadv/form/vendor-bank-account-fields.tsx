"use client";

import { useEffect, useState } from "react";

export type VendorBankAccount = {
  id: string;
  bankAccountNo: string;
  bankIfsc: string;
  beneficiaryName: string;
  bankName: string | null;
  lastUsedAt: string | null;
};

type AppliedAccount = { bankAccountNo: string; bankIfsc: string; beneficiaryName: string; bankName: string | null };

/**
 * Sits above the Bank Details fields of the Payment Advice (NEFT) form. It fetches the selected vendor's saved bank
 * accounts and decides by how many there are: none, nothing shown and the fields stay blank; exactly one, it fills them
 * at once and shows a verify note (they stay editable); more than one, it NEVER fills anything: it lists every account
 * (plus "None of these") and waits for the person to choose. Keyed by vendor and email, so a change of either starts a
 * fresh instance. Accounts the signed-in person may not use were already left out by the server.
 */
function VendorBankAccountFieldsForVendor({ vendorId, accountsUrl, onApply }: { vendorId: string; accountsUrl: string; onApply: (account: AppliedAccount | null) => void }) {
  const [accounts, setAccounts] = useState<VendorBankAccount[]>([]);
  const [choice, setChoice] = useState<string | null>(null); // an account id, "manual", or null (undecided)

  useEffect(() => {
    let cancelled = false;
    fetch(accountsUrl.replace("{id}", encodeURIComponent(vendorId)))
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { accounts?: VendorBankAccount[] } | null) => {
        if (cancelled || !data) return;
        const list = data.accounts ?? [];
        setAccounts(list);
        if (list.length === 1) {
          const only = list[0];
          onApply({ bankAccountNo: only.bankAccountNo, bankIfsc: only.bankIfsc, beneficiaryName: only.beneficiaryName, bankName: only.bankName });
          setChoice(only.id);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the identity of onApply is not meant to retrigger this; the vendor is fixed for the life of this instance (see the key below).
  }, [vendorId, accountsUrl]);

  if (accounts.length === 0) return null;

  const verifyNote = (
    <p className="rounded-md bg-highlight/10 px-3 py-2 text-xs text-highlight-foreground">
      These bank details were auto-filled from a previous submission for this vendor - please verify they&apos;re correct before submitting.
    </p>
  );

  if (accounts.length === 1) return <div className="sm:col-span-2">{verifyNote}</div>;

  return (
    <div className="flex flex-col gap-2 rounded-md border border-primary/20 bg-primary/[0.02] p-3 sm:col-span-2">
      <p className="text-xs font-medium text-primary">This vendor has more than one bank account on file - select the correct one:</p>
      <div className="flex flex-col gap-1.5">
        {accounts.map((account) => (
          <label key={account.id} className="flex items-start gap-2 text-xs text-foreground">
            <input
              type="radio"
              name="vendorBankAccountChoice"
              checked={choice === account.id}
              onChange={() => {
                setChoice(account.id);
                onApply({ bankAccountNo: account.bankAccountNo, bankIfsc: account.bankIfsc, beneficiaryName: account.beneficiaryName, bankName: account.bankName });
              }}
              className="mt-0.5 accent-primary"
            />
            <span>
              A/c ending in {account.bankAccountNo.slice(-4)}, IFSC {account.bankIfsc}
              {account.lastUsedAt ? ` - last used ${new Date(account.lastUsedAt).toLocaleDateString("en-IN")}` : ""}
            </span>
          </label>
        ))}
        <label className="flex items-start gap-2 text-xs text-foreground">
          <input
            type="radio"
            name="vendorBankAccountChoice"
            checked={choice === "manual"}
            onChange={() => {
              setChoice("manual");
              onApply(null);
            }}
            className="mt-0.5 accent-primary"
          />
          <span>None of these - enter new bank details</span>
        </label>
      </div>
      {choice && choice !== "manual" ? verifyNote : null}
    </div>
  );
}

export function VendorBankAccountFields({
  vendorId,
  submitterEmail,
  accountsUrl,
  onApply,
}: {
  vendorId: string | undefined;
  submitterEmail: string;
  /** The saved-accounts address; `{id}` is replaced by the vendor id. */
  accountsUrl: string;
  onApply: (account: AppliedAccount | null) => void;
}) {
  if (!vendorId) return null;
  return <VendorBankAccountFieldsForVendor key={`${vendorId}:${submitterEmail.trim().toLowerCase()}`} vendorId={vendorId} accountsUrl={accountsUrl} onApply={onApply} />;
}
