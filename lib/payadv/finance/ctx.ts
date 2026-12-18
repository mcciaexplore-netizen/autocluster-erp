/**
 * Turns the signed-in person's Payment Desk context into what the Finance writer needs (who is acting, which
 * organisation, which of the two payment kinds they may pay). Pure: no Next.js imports, so the writer's tests can
 * build the same object without a request.
 */
import type { FinanceCtx } from "@/db/payadv/finance-writer";
import type { PaContext } from "../context";
import { hasPaPermission } from "../permissions";

export function financeCtxFor(ctx: Pick<PaContext, "user" | "org" | "settings" | "member" | "perms">, ip: string | null, now?: Date): FinanceCtx {
  return {
    org: { id: ctx.org.id, name: ctx.org.name, address: ctx.org.address, letterheadTitle: ctx.org.letterheadTitle, logoUrl: ctx.org.logoUrl, settings: ctx.org.settings },
    settings: { editLinkDays: ctx.settings.editLinkDays },
    actor: { name: ctx.user.name, memberId: ctx.member.id, userId: ctx.user.id },
    ip,
    canPayNeft: hasPaPermission(ctx.perms, "finance.pay_neft"),
    canPayCash: hasPaPermission(ctx.perms, "finance.pay_cash"),
    now,
  };
}
