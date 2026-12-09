"use client";

import { Loader2, UserPlus, Users } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { useConfirm } from "@/components/common/confirm";
import { SearchBox } from "@/components/common/filter-bar";
import { ActiveChip, NativeSelect, Panel } from "@/components/payadv/admin/shared";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import type { EnrollableUser, PlatformMemberRow } from "@/db/payadv/enrol-writer";
import { enrolEveryErpUserAction, enrolErpUsersAction } from "@/lib/payadv/actions/platform";
import { ENROL_MEMBER_LIST_LIMIT, ENROL_PICKER_LIMIT, enrolEveryoneText, enrolMessage } from "@/lib/payadv/admin/enrol";
import type { PlatformEnrolment } from "@/lib/payadv/data/platform";
import { cn } from "@/lib/utils";

function Chips({ items, empty = "None" }: { items: string[]; empty?: string }) {
  if (!items.length) return <span className="text-muted-foreground">{empty}</span>;
  return (
    <span className="flex flex-wrap gap-1">
      {items.map((t) => (
        <span key={t} className="rounded-full border bg-secondary px-2 py-0.5 text-xs font-medium whitespace-nowrap">
          {t}
        </span>
      ))}
    </span>
  );
}

/** Who already belongs to the organisation, with their ERP roles and their role in the organisation. */
function MembersPanel({ orgName, members, total }: { orgName: string; members: PlatformMemberRow[]; total: number }) {
  return (
    <Panel title="ERP users in this organisation" description={`People who belong to ${orgName}, with the roles they have in the ERP and in this organisation. What they can do here is set under People in the organisation's own back office.`}>
      {!members.length ? (
        <p className="text-sm text-muted-foreground">Nobody yet. Add people below.</p>
      ) : (
        <>
          <ul className="divide-y">
            {members.map((m) => (
              <li key={m.memberId} className={cn("flex flex-col gap-2 py-3 sm:flex-row sm:items-start sm:justify-between", !m.isActive && "text-muted-foreground")}>
                <div className="min-w-0">
                  <p className="font-medium">
                    {m.name} <ActiveChip active={m.isActive} />
                  </p>
                  <p className="truncate text-sm text-muted-foreground">{m.email ?? "No email"}</p>
                </div>
                <dl className="grid gap-1 text-sm sm:text-right">
                  <div className="flex flex-wrap items-center gap-2 sm:justify-end">
                    <dt className="text-muted-foreground">ERP</dt>
                    <dd>
                      <Chips items={m.erpRoles} />
                    </dd>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 sm:justify-end">
                    <dt className="text-muted-foreground">Here</dt>
                    <dd>
                      <Chips items={m.orgRoles} />
                    </dd>
                  </div>
                </dl>
              </li>
            ))}
          </ul>
          {total > ENROL_MEMBER_LIST_LIMIT ? <p className="mt-3 text-sm text-muted-foreground">Showing the first {ENROL_MEMBER_LIST_LIMIT} of {total} people.</p> : null}
        </>
      )}
    </Panel>
  );
}

function UserRow({ u, checked, onToggle }: { u: EnrollableUser; checked: boolean; onToggle: (on: boolean) => void }) {
  return (
    <li className="flex items-start gap-3 py-3">
      <Checkbox className="mt-1" checked={checked} onCheckedChange={(on) => onToggle(on === true)} aria-label={`Select ${u.name}`} />
      <div className="min-w-0 flex-1">
        <p className="font-medium">{u.name}</p>
        <p className="truncate text-sm text-muted-foreground">{u.email ?? "No email"}</p>
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
          <Chips items={u.erpRoles} empty="No ERP role" />
          {u.otherOrganisations.length ? <span className="text-muted-foreground">Also in {u.otherOrganisations.join(", ")}</span> : null}
          {u.switchedOffHere ? <span className="text-muted-foreground">Was switched off here: adding switches them back on</span> : null}
          {!u.erpRoleAllowsDesk ? <span className="text-amber-700">Their ERP role doesn&apos;t allow the Payment Desk yet</span> : null}
        </div>
      </div>
    </li>
  );
}

/** Pick ERP sign-ins and give them one organisation role, or add everyone at once. */
function AddPanel({ data }: { data: PlatformEnrolment }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [dialog, confirm] = useConfirm();
  const [roleId, setRoleId] = useState(data.defaultRoleId ?? "");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const { picker, roles } = data;
  const roleName = roles.find((r) => r.id === roleId)?.name ?? "";
  const shownIds = picker.users.map((u) => u.appUserId);
  const allShown = shownIds.length > 0 && shownIds.every((id) => picked.has(id));

  const toggle = (id: string, on: boolean) =>
    setPicked((s) => {
      const next = new Set(s);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  const done = (r: { enrolled: number; reactivated: number; skipped: { name: string; reason: string }[]; role: { name: string } }) => {
    const text = enrolMessage(r, r.role.name);
    if (r.enrolled) toast.success(text);
    else toast.info(text);
    setPicked(new Set());
    router.refresh();
  };

  const addPicked = async () => {
    const ids = [...picked];
    const others = picker.users.filter((u) => picked.has(u.appUserId) && u.otherOrganisations.length).length;
    const ok = await confirm({
      title: `Add ${ids.length} ${ids.length === 1 ? "person" : "people"} as ${roleName}?`,
      description: `They get the role ${roleName} in ${data.orgName}. Their ERP roles and passwords stay as they are.${others ? ` ${others === 1 ? "One of them already belongs" : `${others} of them already belong`} to another organisation; they stay there too and can switch between organisations.` : ""} Anyone who is already in this organisation keeps their current roles.`,
      confirmLabel: "Add",
    });
    if (!ok) return;
    start(async () => {
      const r = await enrolErpUsersAction(data.orgId, ids, roleId);
      if (!r.ok) return void toast.error(r.message);
      done(r.data);
    });
  };

  const addEveryone = async () => {
    const ok = await confirm({
      title: `Add everyone with an ERP sign-in as ${roleName}?`,
      description: enrolEveryoneText(data.orgName, roleName, picker.everyone, picker.everyoneElsewhere),
      confirmLabel: `Add ${picker.everyone} ${picker.everyone === 1 ? "person" : "people"}`,
    });
    if (!ok) return;
    start(async () => {
      const r = await enrolEveryErpUserAction(data.orgId, roleId, picker.everyone);
      if (!r.ok) return void toast.error(r.message);
      done(r.data);
    });
  };

  return (
    <Panel title="Add ERP users" description="Pick people who already have an ERP sign-in. They keep their own password and ERP roles. Each person gets the one organisation role you choose here; refine it afterwards under People in the organisation's back office.">
      {dialog}
      {!roles.length ? (
        <p className="text-sm text-muted-foreground">This organisation has no role that can be given from here. Create a plain role in its back office first.</p>
      ) : (
        <div className="flex flex-col gap-5">
          <div className="max-w-sm">
            <label htmlFor="enrol-role" className="mb-1 block text-sm font-medium">
              Role in {data.orgName}
            </label>
            <NativeSelect id="enrol-role" value={roleId} onChange={(e) => setRoleId(e.target.value)} disabled={pending}>
              {roles.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </NativeSelect>
            <p className="mt-1 text-sm text-muted-foreground">{roles.find((r) => r.id === roleId)?.description}</p>
          </div>

          <SearchBox label="Search ERP users" placeholder="Search by name or email" />

          {!picker.users.length ? (
            <p className="rounded-2xl border bg-secondary/40 p-4 text-sm text-muted-foreground">{picker.everyone ? "Nobody matches this search." : "Everyone with an ERP sign-in is already in this organisation."}</p>
          ) : (
            <div>
              <label className="flex items-center gap-3 border-b pb-3 text-sm font-medium">
                <Checkbox checked={allShown} onCheckedChange={(on) => setPicked((s) => (on === true ? new Set([...s, ...shownIds]) : new Set([...s].filter((id) => !shownIds.includes(id)))))} aria-label="Select everyone shown" />
                Select everyone shown ({picker.users.length})
              </label>
              <ul className="divide-y">
                {picker.users.map((u) => (
                  <UserRow key={u.appUserId} u={u} checked={picked.has(u.appUserId)} onToggle={(on) => toggle(u.appUserId, on)} />
                ))}
              </ul>
              {picker.matching > ENROL_PICKER_LIMIT ? <p className="mt-3 text-sm text-muted-foreground">Showing the first {ENROL_PICKER_LIMIT} of {picker.matching}. Search to narrow the list down.</p> : null}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <Button disabled={pending || !picked.size || !roleId} onClick={addPicked}>
              {pending ? <Loader2 className="animate-spin" aria-hidden /> : <UserPlus aria-hidden />} Add {picked.size ? `${picked.size} selected` : "selected"}
            </Button>
            {picked.size ? (
              <Button variant="ghost" disabled={pending} onClick={() => setPicked(new Set())}>
                Clear selection
              </Button>
            ) : null}
          </div>

          <div className="flex flex-col gap-3 rounded-2xl border bg-secondary/40 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="font-semibold">Add everyone with an ERP sign-in</p>
              <p className="text-sm text-muted-foreground">
                {picker.everyone ? `${picker.everyone} ${picker.everyone === 1 ? "person is" : "people are"} not in this organisation yet. You'll be asked to confirm.` : "Everyone with an ERP sign-in is already in this organisation."}
              </p>
            </div>
            <Button variant="outline" disabled={pending || !picker.everyone || !roleId} onClick={addEveryone}>
              {pending ? <Loader2 className="animate-spin" aria-hidden /> : <Users aria-hidden />} Add everyone with an ERP sign-in as {roleName || "the chosen role"}
            </Button>
          </div>
        </div>
      )}
    </Panel>
  );
}

/** "ERP users in this organisation": the members, and the picker to add more. Shown to the platform administrator only. */
export function ErpUsersSection({ data }: { data: PlatformEnrolment }) {
  return (
    <>
      <MembersPanel orgName={data.orgName} members={data.members} total={data.membersTotal} />
      <AddPanel data={data} />
    </>
  );
}
