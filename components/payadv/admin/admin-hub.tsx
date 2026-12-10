import { BadgeCheck, Building2, FileText, GitBranch, Hash, History, IdCard, Layers, ListChecks, MapPin, ShieldCheck, Store, Users } from "lucide-react";
import Link from "next/link";
import type { AdminSection, SectionIcon } from "@/lib/payadv/admin/sections";

const ICONS: Record<SectionIcon, React.ComponentType<{ className?: string; "aria-hidden"?: boolean }>> = {
  building: Building2,
  hash: Hash,
  file: FileText,
  list: ListChecks,
  layers: Layers,
  map: MapPin,
  badge: BadgeCheck,
  users: Users,
  shield: ShieldCheck,
  flow: GitBranch,
  id: IdCard,
  store: Store,
  history: History,
};

/** The sections of the back office this person may open, as cards. */
export function AdminHub({ sections }: { sections: AdminSection[] }) {
  return (
    <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {sections.map((s) => {
        const Icon = ICONS[s.icon];
        return (
          <li key={s.href}>
            <Link href={s.href} className="flex h-full gap-4 rounded-2xl border bg-card p-5 transition hover:border-primary/40 hover:bg-secondary/40">
              <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-secondary text-primary">
                <Icon className="size-6" aria-hidden />
              </span>
              <span className="min-w-0">
                <span className="block text-lg font-semibold text-primary">{s.title}</span>
                <span className="mt-0.5 block text-sm text-muted-foreground">{s.description}</span>
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
