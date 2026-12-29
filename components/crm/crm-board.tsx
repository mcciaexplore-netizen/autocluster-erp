"use client";

import { DndContext, DragOverlay, PointerSensor, useDroppable, useSensor, useSensors, type DragEndEvent, type DragStartEvent } from "@dnd-kit/core";
import { ArrowLeft, ArrowRight, Check, ChevronsLeftRight, Handshake, Lock, MoreHorizontal, Palette, Pencil, Plus, SearchX, Settings2, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { usePatches } from "./use-patches";
import { toast } from "sonner";
import { useConfirm } from "@/components/common/confirm";
import { useAskReason } from "@/components/common/reason-dialog";
import { EmptyState } from "@/components/common/empty-state";
import { Can, useCan } from "@/components/auth/permissions-provider";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { deleteLeadsAction, restoreLeadsAction, setLeadPriorityAction, setStageFoldedAction } from "@/lib/actions/crm";
import type { BoardLead, BoardStage, LeadFormOptions } from "@/lib/crm-data";
import type { LeadFormValues } from "@/lib/validation/lead";
import { LeadPanel } from "./lead-panel";
import { useLeadMove } from "./use-lead-move";
import { useActivityFlow } from "./use-activity-flow";
import { StageEditor } from "./stage-editor";
import { CrmMoreMenu } from "./crm-more-menu";
import { useStageActions } from "./stage-actions";
import { useAutoRefresh } from "@/hooks/use-auto-refresh";
import { matchesFilters, sortLeads, todayInIndia } from "@/lib/crm/leads";
import { STAGE_COLOR_KEYS, STAGE_COLORS, stageColor, type StageColor } from "@/lib/crm/stages";
import { cn } from "@/lib/utils";
import { CrmToolbar } from "./crm-toolbar";
import { LeadCard, type LeadCardHandlers } from "./lead-card";
import { QuickAdd } from "./quick-add";
import { startWithOfStage } from "@/lib/crm/start-with";
import { decidesRate } from "@/lib/quotes/rate-kind";
import { useCrmFilters } from "./use-crm-filters";

export function CrmBoard({ stages, leads, options: pickers, canManage }: { stages: BoardStage[]; leads: BoardLead[]; options: LeadFormOptions; canManage: boolean }) {
  const router = useRouter();
  const { filters, sort, set } = useCrmFilters();
  const today = todayInIndia();
  const [pending, startTransition] = useTransition();
  const [dialog, confirm] = useConfirm();
  const [reasonDialog, askReason] = useAskReason();

  // Optimistic changes, cleared whenever fresh data arrives from the server.
  const [local, patchLead] = usePatches<Partial<BoardLead>>(leads);
  const [foldPatch, patchFold] = usePatches<{ folded: boolean }>(stages);
  const all = useMemo(() => leads.map((l) => (local[l.id] ? { ...l, ...local[l.id] } : l)), [leads, local]);
  const visible = useMemo(() => sortLeads(all.filter((l) => matchesFilters(l, filters, today)), sort), [all, filters, sort, today]);
  const inStage = (id: string) => visible.filter((l) => l.stageId === id);
  const stageById = (id: string) => stages.find((s) => s.id === id)!;
  const refreshKey = useMemo(() => leads.map((l) => `${l.id}:${l.stageId}:${l.priority}:${l.nextActivity?.id ?? ""}`).join("|"), [leads]);
  const isFolded = (s: BoardStage) => foldPatch[s.id]?.folded ?? s.isFolded;

  // ---- moving cards (same rules as the stage bar: Lost asks for a reason, Won offers to convert) ----
  const can = useCan();
  const mover = useLeadMove({ stages, lostReasons: pickers.lostReasons });
  const flow = useActivityFlow({ team: pickers.team, onChanged: () => router.refresh() });
  const moveTo = (l: BoardLead, stageId: string) =>
    mover.moveTo(l, stageId, {
      optimistic: () => patchLead(l.id, { stageId, stageChangedAt: new Date().toISOString() }),
      revert: () => patchLead(l.id, { stageId: l.stageId, stageChangedAt: l.stageChangedAt }),
    });

  const handlers: LeadCardHandlers = {
    onMoveTo: moveTo,
    onOpen: (l) => set({ lead: l.id, edit: null, new: null }),
    onPlan: (l) => flow.openPlan({ leadId: l.id, title: l.title, assignedTo: l.assignedToId }),
    onPriority: (l, v) =>
      startTransition(async () => {
        patchLead(l.id, { priority: v });
        const r = await setLeadPriorityAction(l.id, v);
        if (!r.ok) {
          patchLead(l.id, { priority: l.priority });
          toast.error(r.message);
        }
      }),
    onDelete: !can("crm.delete") ? undefined : async (l) => {
      const reason = await askReason({ title: `Delete “${l.title}”?`, description: "Say why it is being deleted. It is removed from the board and the list, and you can undo this straight after.", confirmLabel: "Delete" });
      if (!reason) return;
      const r = await deleteLeadsAction([l.id], reason);
      if (!r.ok) return void toast.error(r.message);
      router.refresh();
      toast.success("Enquiry deleted", {
        action: {
          label: "Undo",
          onClick: async () => {
            const u = await restoreLeadsAction([l.id]);
            if (!u.ok) return void toast.error(u.message);
            router.refresh();
            toast.success("Enquiry restored");
          },
        },
      });
    },
  };

  // ---- quick add -------------------------------------------------------------------
  const firstOpen = stages.find((s) => s.type === "OPEN")!;
  const [quickAdd, setQuickAdd] = useState<string | null>(null);
  const [createDraft, setCreateDraft] = useState<Partial<LeadFormValues> | null>(null);
  const openNew = (draft?: Partial<LeadFormValues>) => {
    setCreateDraft(draft ?? null);
    set({ new: "1", lead: null, edit: null });
  };
  const [tabPick, setTab] = useState<string>(filters.stage ?? firstOpen.id);
  // If the chosen stage was deleted (by anyone), fall back to the first open stage.
  const tab = stages.some((s) => s.id === tabPick) ? tabPick : firstOpen.id;
  const startQuickAdd = (stageId: string) => {
    // These two steps ask questions that only the full form has ("Start with").
    if (startWithOfStage(pickers.stages.find((s) => s.id === stageId)?.key) !== "NORMAL") return openNew({ stageId });
    patchFold(stageId, { folded: false });
    setTab(stageId);
    setQuickAdd(stageId);
  };

  const fold = (s: BoardStage, v: boolean) => {
    patchFold(s.id, { folded: v });
    startTransition(async () => {
      const r = await setStageFoldedAction(s.id, v);
      if (!r.ok) {
        patchFold(s.id, { folded: !v });
        return void toast.error(r.message);
      }
      router.refresh();
    });
  };

  // ---- stages: column menu and the Edit stages panel (same rules) ----------------------
  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const l of leads) c[l.stageId] = (c[l.stageId] ?? 0) + 1;
    return c;
  }, [leads]);
  const stageTools = useStageActions({ stages, counts, onChanged: () => router.refresh() });
  const [editingStages, setEditingStages] = useState(false);
  const columnMenu = (s: BoardStage, desktop: boolean): ColumnMenu | undefined => {
    if (!canManage) return undefined;
    const a = stageTools.actions;
    return {
      rename: () => a.rename(s),
      color: (c) => a.color(s, c),
      fold: desktop ? () => fold(s, true) : undefined,
      moveLeft: a.canMove(s, -1) ? () => a.move(s, -1) : undefined,
      moveRight: a.canMove(s, 1) ? () => a.move(s, 1) : undefined,
      remove: s.type === "OPEN" ? () => a.remove(s) : undefined,
    };
  };
  useAutoRefresh("crm");

  // ---- drag and drop -----------------------------------------------------------------
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 8 } }));
  const [dragging, setDragging] = useState<BoardLead | null>(null);
  const onDragStart = (e: DragStartEvent) => setDragging((e.active.data.current?.lead as BoardLead) ?? null);
  const onDragEnd = (e: DragEndEvent) => {
    setDragging(null);
    const l = e.active.data.current?.lead as BoardLead | undefined;
    const to = e.over?.id as string | undefined;
    if (l && to) moveTo(l, to);
  };

  const quickAddFor = (s: BoardStage) =>
    quickAdd === s.id ? (
      <QuickAdd
        stageId={s.id}
        sources={pickers.sources}
        customerTypes={pickers.customerTypes.filter((t) => decidesRate(t.name))}
        onCancel={() => setQuickAdd(null)}
        onFullForm={(dr) => {
          setQuickAdd(null);
          openNew({
            stageId: s.id,
            title: dr.title,
            companyName: dr.companyName,
            contactName: dr.contactName,
            sourceId: dr.sourceId,
            phone: dr.mobile,
            email: dr.email,
            customerTypeIds: dr.customerTypeId ? [dr.customerTypeId] : [],
          });
        }}
        onDone={() => {
          setQuickAdd(null);
          router.refresh();
        }}
      />
    ) : null;

  const cards = (s: BoardStage, draggable: boolean) =>
    inStage(s.id).map((l) => <LeadCard key={l.id} lead={l} stage={stageById(l.stageId)} stages={stages} today={today} handlers={handlers} draggable={draggable} />);

  const nothingAtAll = leads.length === 0;
  const nothingMatches = !nothingAtAll && visible.length === 0;

  return (
    <>
      {dialog}
      {reasonDialog}
      {mover.elements}
      {flow.elements}
      {stageTools.elements}
      <CrmToolbar
        view="board"
        pickers={pickers}
        onNew={() => openNew()}
        extra={
          <>
            {canManage ? (
              <Button variant="outline" onClick={() => setEditingStages(true)} aria-label="Edit stages" title="Edit stages">
                <Settings2 aria-hidden /> <span className="hidden sm:inline">Edit stages</span>
              </Button>
            ) : null}
            <CrmMoreMenu />
          </>
        }
      />
      {canManage ? <StageEditor open={editingStages} onOpenChange={setEditingStages} stages={stages} counts={counts} actions={stageTools.actions} onChanged={() => router.refresh()} /> : null}

      {nothingAtAll && !quickAdd ? (
        <EmptyState
          icon={Handshake}
          title="No enquiries yet"
          description="Add each phone call, walk-in, website or event enquiry as a card, then move it along as you follow up."
          action={
            <Can perm="crm.edit">
              <Button onClick={() => openNew()}>
                <Plus aria-hidden /> Add the first enquiry
              </Button>
            </Can>
          }
        />
      ) : (
        <>
          {nothingMatches ? (
            <p className="mb-4 flex items-center gap-2 rounded-xl border border-dashed p-4 text-muted-foreground">
              <SearchX className="size-5" aria-hidden /> No enquiries match these filters.
            </p>
          ) : null}

          {/* Phone and tablet: stages as tabs */}
          <div className="lg:hidden">
            <div role="tablist" aria-label="Stages" className="mb-4 grid grid-cols-[repeat(auto-fit,minmax(5.5rem,1fr))] gap-1 rounded-xl bg-secondary p-1">
              {stages.map((s) => (
                <button
                  key={s.id}
                  role="tab"
                  type="button"
                  title={s.name}
                  aria-selected={tab === s.id}
                  onClick={() => setTab(s.id)}
                  className={cn(
                    "flex min-h-16 min-w-0 flex-col items-center justify-center rounded-lg px-1 py-1 text-xs font-medium leading-tight",
                    tab === s.id ? "bg-card text-primary shadow-sm" : "text-muted-foreground",
                  )}
                >
                  <span className="flex max-w-full items-start gap-1">
                    <span className={cn("mt-0.5 size-2 shrink-0 rounded-full", stageColor(s.color).dot)} aria-hidden />
                    <span className="line-clamp-2 [overflow-wrap:anywhere]">{s.name}</span>
                  </span>
                  <span className="text-base font-semibold tabular-nums">{inStage(s.id).length}</span>
                </button>
              ))}
            </div>
            {stages
              .filter((s) => s.id === tab)
              .map((s) => (
                <div key={s.id}>
                  <ColumnHeader stage={s} count={inStage(s.id).length} onQuickAdd={() => startQuickAdd(s.id)} menu={columnMenu(s, false)} />
                  <div role="tabpanel" className="flex flex-col gap-3">
                    {quickAddFor(s)}
                    {cards(s, false)}
                    {!inStage(s.id).length && quickAdd !== s.id ? <p className="rounded-xl border border-dashed p-6 text-center text-muted-foreground">No enquiries in this stage.</p> : null}
                  </div>
                </div>
              ))}
          </div>

          {/* Desktop: drag and drop board */}
          <DndContext id="crm-board" sensors={sensors} onDragStart={onDragStart} onDragEnd={onDragEnd} onDragCancel={() => setDragging(null)}>
            {/*
              Only this box scrolls sideways (Issue #51): the page header, the filters and the side menu stay where they are.
              `relative` makes the box the parent of anything absolutely positioned inside it (the screen-reader-only text on a card, such as
              "Details missing"). Without it that text is not clipped by the box, sits far to the right, and stretches the whole page sideways.
            */}
            <div data-board-scroll className="relative hidden w-full max-w-full min-w-0 gap-3 overflow-x-auto overscroll-x-contain pb-3 lg:flex" aria-busy={pending}>
              {stages.map((s) =>
                isFolded(s) ? (
                  <FoldedColumn key={s.id} stage={s} count={inStage(s.id).length} onUnfold={() => fold(s, false)} dragging={!!dragging} />
                ) : (
                  <Column key={s.id} stage={s} dragging={dragging}>
                    <ColumnHeader stage={s} count={inStage(s.id).length} onQuickAdd={() => startQuickAdd(s.id)} menu={columnMenu(s, true)} />
                    <div className="flex flex-1 flex-col gap-3">
                      {quickAddFor(s)}
                      {cards(s, true)}
                      {!inStage(s.id).length && quickAdd !== s.id ? <p className="rounded-xl border border-dashed p-4 text-center text-sm text-muted-foreground">No enquiries here.</p> : null}
                    </div>
                  </Column>
                ),
              )}
            </div>
            <DragOverlay dropAnimation={null}>
              {dragging ? <LeadCard lead={dragging} stage={stageById(dragging.stageId)} stages={stages} today={today} handlers={handlers} overlay /> : null}
            </DragOverlay>
          </DndContext>
        </>
      )}

      <LeadPanel options={pickers} refreshKey={refreshKey} createDraft={createDraft} />
    </>
  );
}

type ColumnMenu = {
  rename: () => void;
  color: (c: StageColor) => void;
  fold?: () => void;
  moveLeft?: () => void;
  moveRight?: () => void;
  remove?: () => void;
};

function ColumnHeader({ stage, count, onQuickAdd, menu }: { stage: BoardStage; count: number; onQuickAdd: () => void; menu?: ColumnMenu }) {
  return (
    <header className="mb-3">
      <div className={cn("mb-2 h-1.5 rounded-full", stageColor(stage.color).bar)} aria-hidden />
      <div className="flex items-center justify-between gap-1">
        <h2 className="min-w-0 line-clamp-2 text-base leading-tight font-semibold text-primary [overflow-wrap:anywhere]" title={stage.name}>
          {stage.name} <span className="font-normal text-muted-foreground">({count})</span>
        </h2>
        <span className="flex shrink-0 items-center">
          <Can perm="crm.edit">
            <Button variant="ghost" size="icon-sm" className="size-8" aria-label={`Quick add to ${stage.name}`} title="Quick add" onClick={onQuickAdd}>
              <Plus aria-hidden />
            </Button>
          </Can>
          {menu ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon-sm" className="size-8" aria-label={`More for the ${stage.name} column`}>
                  <MoreHorizontal aria-hidden />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuItem className="h-10" onSelect={menu.rename}>
                  <Pencil /> Rename
                </DropdownMenuItem>
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger className="h-10">
                    <Palette /> Change colour
                  </DropdownMenuSubTrigger>
                  <DropdownMenuSubContent className="w-48">
                    {STAGE_COLOR_KEYS.map((c) => (
                      <DropdownMenuItem key={c} className="h-10" onSelect={() => menu.color(c)}>
                        <span className={cn("size-4 rounded-full", STAGE_COLORS[c].bar)} aria-hidden /> {STAGE_COLORS[c].label}
                        {stage.color === c ? <Check className="ml-auto" aria-label="current" /> : null}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
                {menu.fold ? (
                  <DropdownMenuItem className="h-10" onSelect={menu.fold}>
                    <ChevronsLeftRight /> Fold column
                  </DropdownMenuItem>
                ) : null}
                <DropdownMenuItem className="h-10" disabled={!menu.moveLeft} onSelect={menu.moveLeft}>
                  <ArrowLeft /> Move left
                </DropdownMenuItem>
                <DropdownMenuItem className="h-10" disabled={!menu.moveRight} onSelect={menu.moveRight}>
                  <ArrowRight /> Move right
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                {menu.remove ? (
                  <DropdownMenuItem className="h-10 text-destructive focus:text-destructive" onSelect={menu.remove}>
                    <Trash2 /> Delete
                  </DropdownMenuItem>
                ) : (
                  <DropdownMenuItem className="h-auto py-2 text-xs" disabled>
                    <Lock /> The {stage.type === "WON" ? "Won" : "Lost"} stage can&apos;t be deleted
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </span>
      </div>
    </header>
  );
}

function Column({ stage, dragging, children }: { stage: BoardStage; dragging: BoardLead | null; children: React.ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id: stage.id });
  const isHome = dragging?.stageId === stage.id;
  return (
    <section
      ref={setNodeRef}
      aria-label={stage.name}
      className={cn(
        "flex min-h-[60vh] min-w-48 flex-1 basis-0 flex-col rounded-2xl border bg-secondary/50 p-2.5 transition-colors",
        dragging && !isHome && "border-primary/40 bg-sky-50",
        isOver && !isHome && (stage.type === "LOST" ? "border-red-400 bg-red-50" : "border-primary bg-sky-100"),
      )}
    >
      {children}
    </section>
  );
}

/** A folded column: a thin strip with the name and count. Click to unfold. */
function FoldedColumn({ stage, count, onUnfold, dragging }: { stage: BoardStage; count: number; onUnfold: () => void; dragging: boolean }) {
  const { setNodeRef, isOver } = useDroppable({ id: stage.id });
  return (
    <button
      ref={setNodeRef}
      type="button"
      onClick={onUnfold}
      aria-label={`${stage.name}, ${count} ${count === 1 ? "enquiry" : "enquiries"}. Folded, click to unfold.`}
      title="Click to unfold"
      className={cn(
        "flex min-h-[60vh] w-12 shrink-0 flex-col items-center gap-3 rounded-2xl border bg-secondary/50 py-3 hover:border-primary/40",
        dragging && "border-primary/40 bg-sky-50",
        isOver && "border-primary bg-sky-100",
      )}
    >
      <span className={cn("h-6 w-1.5 rounded-full", stageColor(stage.color).bar)} aria-hidden />
      <span className="rounded-full bg-card px-1.5 text-sm font-semibold tabular-nums">{count}</span>
      <span className="text-sm font-semibold text-primary [writing-mode:vertical-rl]">{stage.name}</span>
    </button>
  );
}
