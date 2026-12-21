import { runCard } from "@/lib/dashboard/run";
import type { CardContext, DashboardCard } from "@/lib/dashboard/types";
import { CardContents, CardFailed, CardFrame } from "./card-view";

/** Loads one card on the server; the page puts each in its own Suspense block so the cards appear as they are ready. */
export async function CardLoader({ card, ctx }: { card: DashboardCard; ctx: CardContext }) {
  const r = await runCard(card, ctx);
  if (!r.ok) return <CardFailed title={card.title} description={card.description} message={r.message} />;
  return (
    <CardFrame title={card.title} description={`${card.description}${card.usesRange ? ` For ${ctx.range.label}.` : " As of now."}`}>
      <CardContents body={r.body} />
    </CardFrame>
  );
}
