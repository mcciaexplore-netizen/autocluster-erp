import { ArrowRight, Briefcase } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { AreaGate } from "@/components/auth/area-gate";
import { PageHeader } from "@/components/common/page-header";

/** Checks who is signed in and what they may see (forbidden() otherwise), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Job openings" };

/**
 * Settings > Job openings is no longer a list of its own (Issue #92): the openings and the applications are in HR > Recruitment,
 * the one list the website's Careers page reads. This page only points there.
 */
export default function OpeningsPage() {
  return (
    <AreaGate perm={["openings.manage", "careers.applications"]} area="the job openings">
      <div className="mx-auto max-w-4xl">
        <PageHeader title="Job openings" description="The website's job openings and the applications from it are now in HR > Recruitment." />
        <div className="flex flex-col items-start gap-3 rounded-2xl border bg-card p-5">
          <p className="flex items-center gap-2 text-base">
            <Briefcase className="size-5 text-primary" aria-hidden />
            Add, change and close openings, switch Show on website on or off, and follow applicants from Applied to Hired, in HR &gt; Recruitment.
          </p>
          <p className="text-sm text-muted-foreground">Recruitment is for HR and Admin. Ask them if an opening needs to change.</p>
          <Link href="/hr/recruitment" className="inline-flex items-center gap-1 font-medium text-primary hover:underline">
            Open HR &gt; Recruitment <ArrowRight className="size-4" aria-hidden />
          </Link>
        </div>
      </div>
    </AreaGate>
  );
}
