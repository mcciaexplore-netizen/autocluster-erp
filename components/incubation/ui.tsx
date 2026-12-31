"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Field } from "@/components/forms/field";
import { fieldCls, Tag } from "@/components/projects/ui";
import { APPLICANT_STATUS, type ApplicantStatus, DEPOSIT_STATUS, PROFILE_STATUS, REQUEST_STATUS, type DepositStatus, type ProfileStatus, type RequestStatus } from "@/lib/incubation/rules";
import { cn } from "@/lib/utils";

const TABS = [
  { href: "/incubation", label: "Incubatees" },
  { href: "/incubation/applicants", label: "Asking to join" },
  { href: "/incubation/jury", label: "Jury rounds" },
  { href: "/incubation/people", label: "Mentors and jury" },
  { href: "/incubation/sessions", label: "Sessions" },
  { href: "/incubation/requests", label: "Service requests" },
  { href: "/incubation/bills", label: "Rent bills" },
];

/** On a phone the strip scrolls sideways inside its own box, and the page itself never does. Another department has the service requests only. */
export function IncubationTabs({ all }: { all: boolean }) {
  const path = usePathname();
  const at = TABS.slice(1).find((t) => path.startsWith(t.href)) ?? TABS[0];
  return (
    <nav aria-label="Incubation sections" className="mb-5 flex gap-1 overflow-x-auto border-b pb-3">
      {TABS.filter((t) => all || t.href === "/incubation/requests").map((t) => (
        <Link key={t.href} href={t.href} aria-current={t === at ? "page" : undefined} className={cn("inline-flex h-11 shrink-0 items-center rounded-xl px-4 text-base font-medium", t === at ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-secondary hover:text-foreground")}>
          {t.label}
        </Link>
      ))}
    </nav>
  );
}

const P = { ACTIVE: "ok", GRADUATED: "closed", LEFT: "cancelled" } as const;
export const ProfileTag = ({ status }: { status: ProfileStatus }) => <Tag tone={P[status]}>{PROFILE_STATUS[status]}</Tag>;
const A = { ENQUIRY: "soon", SELECTED: "ok", REJECTED: "cancelled", WITHDRAWN: "cancelled", JOINED: "closed" } as const;
export const ApplicantTag = ({ status }: { status: ApplicantStatus }) => <Tag tone={A[status]}>{APPLICANT_STATUS[status]}</Tag>;
const D = { DUE: "soon", HELD: "ok", SETTLED: "closed" } as const;
export const DepositTag = ({ status }: { status: DepositStatus }) => <Tag tone={D[status]}>Deposit: {DEPOSIT_STATUS[status].toLowerCase()}</Tag>;
const R = { OPEN: "soon", IN_PROGRESS: "info", DONE: "ok", CANCELLED: "cancelled" } as const;
export const RequestTag = ({ status }: { status: RequestStatus }) => <Tag tone={R[status]}>{REQUEST_STATUS[status]}</Tag>;

export const areaCls = "w-full rounded-xl border border-input bg-card px-3 py-2 text-base";

/** One text box of a form kept as an object of texts. */
export function Box<T extends Record<string, unknown>>({ v, set, k, label, helper, optional, type, max = 200, rows }: { v: T; set: (p: Partial<T>) => void; k: keyof T & string; label: string; helper?: string; optional?: boolean; type?: string; max?: number; rows?: number }) {
  const value = String(v[k] ?? "");
  const change = (x: string) => set({ [k]: x } as Partial<T>);
  return (
    <Field label={label} helper={helper} required={!optional} optional={optional}>
      {(p) => (rows ? <textarea {...p} rows={rows} maxLength={max} value={value} onChange={(e) => change(e.target.value)} className={areaCls} /> : <input {...p} type={type ?? "text"} maxLength={type ? undefined : max} value={value} onChange={(e) => change(e.target.value)} className={fieldCls} autoComplete="off" />)}
    </Field>
  );
}
export function Pick<T extends Record<string, unknown>>({ v, set, k, label, options, empty, helper, optional }: { v: T; set: (p: Partial<T>) => void; k: keyof T & string; label: string; options: { value: string; label: string }[]; empty: string; helper?: string; optional?: boolean }) {
  return (
    <Field label={label} helper={helper} required={!optional} optional={optional}>
      {(p) => (
        <select {...p} value={String(v[k] ?? "")} onChange={(e) => set({ [k]: e.target.value } as Partial<T>)} className={fieldCls}>
          <option value="">{empty}</option>
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}
