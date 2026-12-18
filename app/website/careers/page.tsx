import type { Metadata } from "next";
import { Briefcase } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { publicOpenings, publicOrgName, type PublicOpening } from "@/lib/recruitment/openings";

/**
 * The public Careers page (ADDITION, not in the App Hub; same pattern as the ERP's public Events page): every job that can be applied for,
 * with an Apply button to its public application form (/apply/<token>). It needs no sign-in (proxy.ts lets it through) and shows exactly what
 * the feed at /api/public/jobs carries: nothing about applications or candidates.
 */
export const metadata: Metadata = { title: { absolute: "Careers" } };

export default function PublicCareersPage() {
  return (
    <main className="mx-auto min-h-dvh max-w-4xl px-4 py-10 md:py-14">
      <Suspense fallback={<Skeleton className="h-96 rounded-2xl" />}>
        <Openings />
      </Suspense>
    </main>
  );
}

async function Openings() {
  const [jobs, org] = await Promise.all([publicOpenings(), publicOrgName()]);
  return (
    <>
      <header className="mb-8">
        {org ? <p className="text-sm font-medium uppercase tracking-wide text-muted-foreground">{org}</p> : null}
        <h1 className="font-title text-4xl text-primary md:text-5xl">Careers</h1>
        <p className="mt-2 text-muted-foreground">Current job openings. Choose one and apply online.</p>
      </header>
      {jobs.length ? (
        <ul className="grid gap-5">
          {jobs.map((j) => (
            <Opening key={j.applyPath} j={j} />
          ))}
        </ul>
      ) : (
        <p className="rounded-2xl border border-dashed bg-card px-6 py-14 text-center text-muted-foreground">There are no openings right now. Please check back soon.</p>
      )}
    </>
  );
}

function Opening({ j }: { j: PublicOpening }) {
  return (
    <li className="flex flex-col gap-3 rounded-2xl border bg-card p-5 shadow-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="rounded-full bg-secondary px-2.5 py-0.5 text-xs font-medium text-primary">{j.department}</span>
        <span className="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
          <Briefcase className="size-3" aria-hidden /> {j.employmentTypeLabel}
        </span>
      </div>
      <h2 className="text-xl font-semibold text-primary">{j.title}</h2>
      {j.description || j.requirements ? (
        <details className="text-sm">
          <summary className="cursor-pointer font-medium text-primary">About the role</summary>
          {j.description ? <p className="mt-2 whitespace-pre-line text-muted-foreground">{j.description}</p> : null}
          {j.requirements ? (
            <>
              <p className="mt-3 font-medium text-foreground">Requirements</p>
              <p className="mt-1 whitespace-pre-line text-muted-foreground">{j.requirements}</p>
            </>
          ) : null}
        </details>
      ) : null}
      <Link href={j.applyPath} className="inline-flex h-11 w-fit items-center rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground hover:bg-primary/90">
        Apply
      </Link>
    </li>
  );
}
