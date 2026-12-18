import { Suspense } from "react";
import { notFound } from "next/navigation";
import { ListScreenView } from "@/components/approvals/ListScreenView";
import { RecommendationTabs } from "@/components/approvals/RecommendationTabs";
import { RetiredBudgets } from "@/components/approvals/RetiredBudgets";
import { TableSkeleton } from "@/components/approvals/Skeletons";
import { FULL_ACCESS_ROLES, PERSONAL_PAGES, REVIEW_LABEL, REVIEW_TAB_LABEL, allNavItems, canSee, decidesIn, parseRecommendationPath, parseReviewPath } from "@/lib/approvals/approvals.manifest";
import { canDeleteBudgets } from "@/lib/approvals/budget-delete";
import { requirePage } from "@/lib/approvals/guard";
import { hasRole } from "@/lib/approvals/host-adapter";
import { parseListParams } from "@/lib/approvals/list-params";
import { reviewItemsFor } from "@/lib/approvals/request-queries";
import { resolveScreen } from "@/lib/approvals/screens";
import { watchRules } from "@/lib/approvals/watchers";
import { isWatchingPath } from "@/lib/approvals/watching";

/** Reads who is signed in and what they may open (a 404 otherwise), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

type Params = Promise<{ slug: string[] }>;
type Sp = Promise<Record<string, string | string[] | undefined>>;

/**
 * The list screens (Approved HR requests, Pending Expenditure Requests, the DG's inbox, ...) all live here: each is the same table with
 * a different starting filter (see screens.ts). A path that is not in the menu, or that this person's roles do not allow, is a plain
 * 404, and so is every one of these pages for someone without full access (they only get the forms). A real page placed at the same
 * path takes over from this one.
 *
 * The Pending, Approved and Rejected lists of HR and of Expenditure (/approvals/review/hr/pending, ...) are the approver's own place to
 * work, opened from their cards on the Approval System page. Only someone who approves that kind of request, or oversees them all, may open them.
 * The Director General has one place instead, Recommended (/approvals/review/recommendation/hr and .../expenditure): what was recommended to them.
 */
/** The table streams in under whatever is above it; every check that can make the page a 404 has already run by then. */
const Streamed = ({ children }: { children: React.ReactNode }) => <Suspense fallback={<TableSkeleton />}>{children}</Suspense>;

export default function Page({ params, searchParams }: { params: Params; searchParams: Sp }) {
  return (
    <Suspense fallback={<TableSkeleton />}>
      <Body params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function Body({ params, searchParams }: { params: Params; searchParams: Sp }) {
  const { slug } = await params;
  const path = `/approvals/${slug.join("/")}`;
  const review = parseReviewPath(slug);
  const recommended = parseRecommendationPath(slug);
  const watching = isWatchingPath(slug);
  const item = allNavItems().find((i) => i.href === path);
  if (!item && !review && !recommended && !resolveScreen(slug, false)) notFound();
  // A list open to every requester (their own Approved Forms) needs no more than being signed in, and so does the Budget place (anyone in the
  // hub can be picked to approve a budget; whether they have that place is checked below). Every other list needs full access.
  // All Approvals needs only that the person has watching rules (checked below): watchers are often plain hub users.
  const user = await (item?.roles?.includes("requester") || review?.key === "budget" || watching ? requirePage() : requirePage(...FULL_ACCESS_ROLES));
  if (watching) {
    // Everything this person's watching rules match, read only. Someone with no rules gets a 404, whatever else they may see.
    if (!(await watchRules(user.id)).length) notFound();
    // Named by the heading above it (All Approvals, Approval System), so the list's own title is left out.
    return <div className="page-enter"><Streamed><ListScreenView slug={slug.join("/")} screen={{ ...resolveScreen(slug, false)!, title: "" }} params={parseListParams(await searchParams)} user={user} /></Streamed></div>;
  }
  if (item && !canSee(item, user.roles)) notFound();
  if (recommended) {
    // The Director General's place: what was recommended to them, a tab each for HR and Expenditure.
    const mine = (await reviewItemsFor(user)).find((i) => i.key === "recommendation");
    if (!mine?.counts) notFound();
    return (
      <div className="page-enter">
        <RecommendationTabs active={recommended} counts={mine.counts} />
        <Streamed><ListScreenView slug={slug.join("/")} screen={resolveScreen(slug, true)!} params={parseListParams(await searchParams)} user={user} /></Streamed>
      </div>
    );
  }
  if (review) {
    // HR and Expenditure, each with Pending, Approved and Rejected (chosen in the Approval System sidebar). An approver opens the place the
    // their role gives them (HR Admin: HR, Expense Admin: Expenditure); the Director General opens both, as the final approver of each.
    const items = await reviewItemsFor(user);
    if (!items.some((i) => i.key === review.key) && !hasRole(user, "dg")) notFound();
    const screen = { ...resolveScreen(slug, decidesIn(review.key, user.roles))!, title: `${REVIEW_TAB_LABEL[review.tab]} ${REVIEW_LABEL[review.key]} Approvals` };
    return <div className="page-enter"><Streamed><ListScreenView slug={slug.join("/")} screen={screen} params={parseListParams(await searchParams)} user={user} /></Streamed></div>;
  }
  const listed = resolveScreen(slug, false);
  // A personal list (My Approved Requests) is named by the heading above it, so its own title is left out.
  const screen = listed && PERSONAL_PAGES[path] ? { ...listed, title: "" } : listed;
  if (screen) {
    return (
      <div className="page-enter">
        <Streamed><ListScreenView slug={slug.join("/")} screen={screen} params={parseListParams(await searchParams)} user={user} /></Streamed>
        {/* All Budgets: the deleted budgets' retired IDs, for those who can delete budgets. */}
        {slug.join("/") === "budget/all" && canDeleteBudgets(user) && <Streamed><RetiredBudgets /></Streamed>}
      </div>
    );
  }
  notFound();
}
