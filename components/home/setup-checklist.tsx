import { ArrowRight, CheckCircle2, Circle, ListChecks } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { getSetupChecklist } from "@/lib/setup-checklist";

/** Home, for admins: what this copy of the ERP still needs. Shows nothing once every item is done (lib/setup-checklist.ts). */
export async function SetupChecklist() {
  const items = await getSetupChecklist();
  if (!items) return null;
  const done = items.filter((i) => i.done).length;
  return (
    <section className="mb-8" aria-labelledby="setup-heading">
      <Card className="border-primary/30">
        <CardContent>
          <div className="mb-4 flex flex-wrap items-center gap-3">
            <ListChecks className="size-6 text-primary" aria-hidden />
            <h2 id="setup-heading" className="flex-1 text-xl font-semibold">
              Set-up checklist
            </h2>
            <span className="text-sm text-muted-foreground tabular-nums">
              {done} of {items.length} done
            </span>
          </div>
          <p className="mb-4 text-sm text-muted-foreground">Each item ticks itself once it is done. This card goes away when everything is ticked.</p>
          <ul className="divide-y">
            {items.map((i) => (
              <li key={i.key} className="flex flex-wrap items-center gap-3 py-3">
                {i.done ? <CheckCircle2 className="size-5 shrink-0 text-emerald-700" aria-label="Done" /> : <Circle className="size-5 shrink-0 text-muted-foreground" aria-label="Not done yet" />}
                <div className="min-w-0 flex-1">
                  <div className={i.done ? "font-medium text-muted-foreground line-through" : "font-medium"}>{i.label}</div>
                  {!i.done ? <div className="text-sm text-muted-foreground">{i.hint}</div> : null}
                </div>
                <Button asChild size="sm" variant={i.done ? "ghost" : "outline"}>
                  <Link href={i.href}>
                    {i.action} <ArrowRight aria-hidden />
                  </Link>
                </Button>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
    </section>
  );
}
