import "server-only";
import { cleanOverride, type Override } from "@/db/invoicing-po";
import { stateByCode } from "@/lib/india";
import { UserFacingError } from "@/db/quote-writer";
import { can } from "@/lib/auth/can";
import type { CurrentUser } from "@/lib/auth/current-user";
import { denyMessage } from "@/lib/auth/guard";
import type { Permission } from "@/lib/auth/permissions";

/**
 * Making a sales order, raising an invoice and cancelling are rights for a department: a Level 3 person may do it for the departments they
 * work in. The action checks the right first (anyone with it anywhere), then, once it knows which record it is, this checks the department.
 */
export function needDept(me: CurrentUser, perm: Permission, dept: string | null | undefined): void {
  if (dept === undefined) throw new UserFacingError("This could not be found. It may have been removed.");
  if (!can(me, perm, { dept })) throw new UserFacingError(denyMessage(perm, dept ?? undefined));
}

/**
 * The place of supply follows the bill-to company's state (the ship-to company alone never changes it). Anyone else than Accounts
 * (invoicing.override) may not change it, and Accounts must say why. Returns the reason to keep in the History when the place differs from
 * the bill-to state, null when it follows it (or when either state is not known yet).
 */
export function placeReasonFrom(me: CurrentUser, f: { billTo: { stateCode: string }; placeOfSupplyCode: string; placeReason?: string | null }): { reason: string; text: string } | null {
  const bill = (f.billTo.stateCode ?? "").trim();
  const place = (f.placeOfSupplyCode ?? "").trim();
  if (!bill || !place || bill === place) return null;
  const home = stateByCode(bill)?.name ?? bill;
  if (!can(me, "invoicing.override")) throw new UserFacingError(`The place of supply follows the bill-to company's state (${home}). Only Accounts can change it, and they say why.`);
  const o = cleanOverride(f.placeReason);
  if (!o) throw new UserFacingError(`The place of supply is not the bill-to company's state (${home}). Please write why.`);
  return { reason: o.reason, text: `${stateByCode(place)?.name ?? place} instead of ${home}` };
}

/**
 * A reason typed to go past a limit (the PO balance, the PO amount, the invoice amount on a credit note). Only someone with
 * invoicing.override may type one: anybody else is refused in plain words, and an empty reason means "no override".
 */
export function overrideFrom(me: CurrentUser, reasonText: string | null | undefined): Override | null {
  const o = cleanOverride(reasonText);
  if (o && !can(me, "invoicing.override")) throw new UserFacingError(denyMessage("invoicing.override"));
  return o;
}
