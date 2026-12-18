"use client";

import Link from "next/link";
import { useState } from "react";
import { useConfirm } from "@/components/recruitment/host/ConfirmDialog";
import { setStageAction } from "@/lib/recruitment/actions/admin";
import { REC_STAGES, STAGE_LABEL, type RecStage } from "@/lib/recruitment/rec.manifest";
import { Badge, ScoreBadge } from "./ui";
import { useAct } from "./use-act";

export type PipelineCard = { id: string; name: string; jobTitle: string; department: string; departmentColor: string; aiScore: number | null; days: number; status: RecStage; inHrStudio?: boolean };

/**
 * The pipeline as columns, New to Rejected. Drag a card to another column to move the candidate (with the keyboard: the card's "Move to"
 * list). Moving to Shortlisted or Rejected emails them, so those ask first.
 */
export function PipelineBoard({ cards: initial }: { cards: PipelineCard[] }) {
  const { pending, act } = useAct();
  const confirm = useConfirm();
  const [cards, setCards] = useState(initial);
  const [over, setOver] = useState<RecStage | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const move = async (id: string, to: RecStage) => {
    const card = cards.find((c) => c.id === id);
    if (!card || card.status === to) return;
    if ((to === "shortlisted" || to === "rejected") && !(await confirm({ title: `Move ${card.name} to ${STAGE_LABEL[to]}?`, message: `They are emailed the "${STAGE_LABEL[to]}" message.`, confirmLabel: "Move", danger: to === "rejected" }))) return;
    setCards((cs) => cs.map((c) => (c.id === id ? { ...c, status: to, days: 0 } : c)));
    act(() => setStageAction([id], to), { done: `${card.name}: ${STAGE_LABEL[to]}.` });
  };
  return (
    <div className="grid auto-cols-[minmax(230px,1fr)] grid-flow-col gap-3 overflow-x-auto pb-3" aria-busy={pending}>
      {REC_STAGES.map((stage) => {
        const col = cards.filter((c) => c.status === stage);
        return (
          <section key={stage} aria-label={STAGE_LABEL[stage]}
            className={`flex min-h-64 flex-col gap-2 rounded-[12px] bg-alt p-2 ${over === stage ? "outline-2 outline-dashed outline-primary" : ""}`}
            onDragOver={(e) => { e.preventDefault(); setOver(stage); }} onDragLeave={() => setOver((o) => (o === stage ? null : o))}
            onDrop={(e) => { e.preventDefault(); setOver(null); const id = e.dataTransfer.getData("text/plain"); if (id) void move(id, stage); }}>
            <h2 className="flex items-center justify-between px-1.5 pt-1 text-sm font-bold text-ink">{STAGE_LABEL[stage]}<span className="rounded-full bg-white px-2 text-xs text-muted">{col.length}</span></h2>
            {col.map((c) => (
              <article key={c.id} draggable onDragStart={(e) => { e.dataTransfer.setData("text/plain", c.id); setDragging(c.id); }} onDragEnd={() => setDragging(null)}
                className={`cursor-grab space-y-1.5 rounded-[10px] border border-line bg-white p-3 shadow-sm ${dragging === c.id ? "opacity-50" : ""}`} data-card={c.id}>
                <div className="flex items-start justify-between gap-2">
                  <Link href={`/recruitment/admin/candidates/${c.id}`} className="font-semibold leading-snug text-ink hover:text-primary">{c.name}</Link>
                  <ScoreBadge score={c.aiScore} />
                </div>
                <p className="text-xs text-muted">{c.jobTitle}</p>
                {c.inHrStudio && <Badge tone="green">In HR Studio</Badge>}
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="rounded-full px-2 py-0.5 font-semibold text-white" style={{ background: c.departmentColor }}>{c.department}</span>
                  <span className="text-subtle">{c.days === 0 ? "today" : `${c.days} ${c.days === 1 ? "day" : "days"}`}</span>
                </div>
                <label className="sr-only" htmlFor={`move-${c.id}`}>Move {c.name} to</label>
                <select id={`move-${c.id}`} className="sr-only focus:not-sr-only focus:input" value={c.status} onChange={(e) => void move(c.id, e.target.value as RecStage)}>
                  {REC_STAGES.map((s) => <option key={s} value={s}>{STAGE_LABEL[s]}</option>)}
                </select>
              </article>
            ))}
          </section>
        );
      })}
    </div>
  );
}
