import { Layers } from "lucide-react";
import Link from "next/link";
import { FormSection } from "@/components/forms/field";
import type { OrgLevel } from "@/lib/org-data";

/** Settings > Organisation: ACDRI's 13 authority levels and who holds each. A level is a set of permissions; one person can hold several. */
export function LevelsCard({ levels }: { levels: OrgLevel[] }) {
  return (
    <FormSection
      title="The 13 authority levels"
      description="A level is a set of permissions, not a job title: one person can hold several. Give a level to a person in Settings > Users; change what a level allows in Settings > Roles."
      icon={<Layers className="size-5" />}
    >
      <ol className="divide-y">
        {levels.map((l) => (
          <li key={l.no} className="flex flex-col gap-1 py-3" data-level={l.no}>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="font-medium">Level {l.no}: {l.name} <span className="text-sm font-normal text-muted-foreground">· works in {l.works}</span></h3>
              {l.roleId ? (
                <Link href={`/settings/roles/${l.roleId}`} className="text-sm text-primary underline-offset-4 hover:underline">What this level allows</Link>
              ) : (
                <span className="text-sm text-amber-800 dark:text-amber-200">This level has not been created in this copy yet.</span>
              )}
            </div>
            <p className="text-sm text-muted-foreground">{l.summary}</p>
            <p className="text-sm wrap-anywhere">
              {l.holders.length ? <>Held by: {l.holders.map((h) => h.name).join(", ")}</> : <span className="text-muted-foreground">Nobody holds this level yet.</span>}
            </p>
          </li>
        ))}
      </ol>
    </FormSection>
  );
}
