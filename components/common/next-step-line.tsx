import { ArrowRight } from "lucide-react";
import Link from "next/link";
import type { NextStep } from "@/lib/next-step";

/** "Next: Assistant Manager of Rapid Prototyping checks this form (Name)", and what is missing when nobody is set for the step. */
export function NextStepLine({ next }: { next: NextStep | null }) {
  if (!next) return null;
  const linkCls = "font-medium underline underline-offset-2";
  return (
    <div role="status" aria-label="Next step" className="mb-4 flex gap-2 rounded-xl border border-sky-300 bg-sky-50 px-4 py-3 text-sm text-sky-950 wrap-anywhere print:hidden">
      <ArrowRight className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div className="min-w-0">
        <p>
          <strong>Next:</strong> {next.text}.
          {next.link ? (
            <>
              {" "}
              <Link href={next.link.href} className={linkCls}>
                {next.link.label}
              </Link>
            </>
          ) : null}
        </p>
        {next.missing ? (
          <p className="mt-1 font-medium text-amber-900">
            {next.missing.text}
            {next.missing.href ? (
              <>
                {" "}
                in{" "}
                <Link href={next.missing.href} className={linkCls}>
                  {next.missing.where}
                </Link>
              </>
            ) : null}
            .
          </p>
        ) : null}
      </div>
    </div>
  );
}
