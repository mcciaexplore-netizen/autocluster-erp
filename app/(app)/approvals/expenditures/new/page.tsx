import { Suspense } from "react";
import { redirect } from "next/navigation";

/** Reads the address's query, so it blocks on the server: no instant-navigation validation. */
export const instant = false;

type Sp = Promise<Record<string, string | string[] | undefined>>;

export default function Page({ searchParams }: { searchParams: Sp }) {
  return (
    <Suspense fallback={null}>
      <Body searchParams={searchParams} />
    </Suspense>
  );
}

/** There is one expense form for every amount now; the old ₹10,000+ address opens it, with anything carried in the address kept. */
async function Body({ searchParams }: { searchParams: Sp }): Promise<null> {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(await searchParams)) if (typeof v === "string") q.set(k, v);
  redirect(`/approvals/expenses/new${q.size ? `?${q}` : ""}`);
}
