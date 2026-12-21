/** Runs one card. A card that fails (a table not there yet on a copy that has not had its database files applied, say) says so; the others still show. */
import { canAny } from "@/lib/auth/can";
import type { CardBody, CardContext, DashboardCard } from "./types";

export type CardResult = { ok: true; body: CardBody } | { ok: false; message: string };

export async function runCard(card: DashboardCard, ctx: CardContext): Promise<CardResult> {
  // The module's own right, checked again here: a card never loads for someone the module's own page would refuse.
  if (!canAny(ctx.me, card.needs)) return { ok: false, message: "You may not see this card." };
  try {
    return { ok: true, body: await card.load(ctx) };
  } catch (e) {
    console.error(`dashboard card ${card.key}`, e);
    return { ok: false, message: "This card could not be loaded just now. The other cards are fine." };
  }
}
