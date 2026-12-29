"use client";

import { CheckCheck } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { markNoticesReadAction } from "@/lib/actions/notices";

/** `offModule`: the notice is about a module that is switched off, so it does not open; the name is shown instead. */
export type NoticeRow = { id: string; title: string; body: string | null; link: string | null; read: boolean; at: string; offModule: string | null };

const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

/** The person's notices, newest first. Opening one marks it read and goes to its record; "Mark all read" clears the count. */
export function NoticeList({ notices }: { notices: NoticeRow[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const unread = notices.filter((n) => !n.read).length;
  const mark = async (id?: string) => {
    const r = await markNoticesReadAction(id);
    if (!r.ok) toast.error(r.message);
  };
  if (!notices.length) return <p className="rounded-2xl border bg-card p-6 text-muted-foreground">No notices yet. Reminders, decisions on your requests and requests waiting for you appear here.</p>;
  return (
    <section className="rounded-2xl border bg-card">
      <div className="flex min-h-14 items-center justify-between gap-3 border-b px-4 py-2 sm:px-6">
        <p className="text-sm text-muted-foreground">{unread ? `${unread} unread` : "All read"}</p>
        {unread ? (
          <Button type="button" variant="outline" disabled={pending} onClick={() => start(() => mark())}>
            <CheckCheck aria-hidden /> Mark all read
          </Button>
        ) : null}
      </div>
      <ul className="divide-y">
        {notices.map((n) => (
          <li key={n.id}>
            <button
              type="button"
              className="flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-secondary sm:px-6"
              onClick={() =>
                start(async () => {
                  if (!n.read) await mark(n.id);
                  if (n.link) router.push(n.link);
                })
              }
            >
              <span className={cn("mt-2 size-2 shrink-0 rounded-full", n.read ? "bg-transparent" : "bg-primary")} aria-hidden />
              <span className="min-w-0 flex-1 break-words">
                <span className={cn("block", !n.read && "font-semibold")}>
                  {n.title}
                  {n.read ? null : <span className="sr-only"> (unread)</span>}
                </span>
                {n.body ? <span className="block text-sm text-muted-foreground">{n.body}</span> : null}
                <span className="block text-xs text-muted-foreground">
                  {when(n.at)}
                  {n.offModule ? ` · ${n.offModule} is switched off, so this can't be opened now.` : ""}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
