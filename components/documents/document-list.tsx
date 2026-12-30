"use client";

import { Plus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { PageHeader } from "@/components/common/page-header";
import { fieldCls, Tag } from "@/components/projects/ui";
import { Button } from "@/components/ui/button";
import type { DocumentListView } from "@/lib/documents-data";
import { formatDate } from "@/lib/format";
import { DocumentFormDialog } from "./document-form";
import { VersionTag } from "./ui";

export function DocumentList({ data }: { data: DocumentListView }) {
  const router = useRouter();
  const [adding, setAdding] = useState(false);
  const [find, setFind] = useState("");
  const [type, setType] = useState("");
  const [dept, setDept] = useState("");
  const [only, setOnly] = useState("");
  const waiting = data.rows.filter((r) => r.waiting).length;
  const rows = useMemo(() => {
    const f = find.trim().toLowerCase();
    return data.rows.filter(
      (r) =>
        (!f || `${r.number} ${r.title} ${r.owner}`.toLowerCase().includes(f)) &&
        (!type || r.type === type) &&
        (!dept || (dept === "COMMON" ? !r.deptCode : r.deptCode === dept)) &&
        (only === "waiting" ? r.waiting : only === "review" ? r.reviewDue && !r.withdrawn : only === "withdrawn" ? r.withdrawn : !r.withdrawn),
    );
  }, [data.rows, find, type, dept, only]);
  return (
    <div>
      <PageHeader
        title="Documents"
        description="The current version of each document: your departments' documents and the common ones."
        actions={
          data.manage ? (
            <Button type="button" onClick={() => setAdding(true)}>
              <Plus aria-hidden /> Register a document
            </Button>
          ) : null
        }
      />
      {waiting ? (
        <button type="button" onClick={() => setOnly(only === "waiting" ? "" : "waiting")} aria-pressed={only === "waiting"} className="mb-4 w-full rounded-2xl border border-amber-300 bg-amber-50 p-4 text-left text-amber-900">
          <strong>{waiting}</strong> {waiting === 1 ? "version waits" : "versions wait"} for you to check or approve.
        </button>
      ) : null}
      <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <input type="search" aria-label="Find a document" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find by number, title or owner" className={fieldCls} autoComplete="off" />
        <select aria-label="Type" value={type} onChange={(e) => setType(e.target.value)} className={fieldCls}>
          <option value="">All types</option>
          {data.typeNames.map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
        <select aria-label="Department" value={dept} onChange={(e) => setDept(e.target.value)} className={fieldCls}>
          <option value="">All departments</option>
          <option value="COMMON">Common</option>
          {data.depts.map((d) => (
            <option key={d.code} value={d.code}>
              {d.name}
            </option>
          ))}
        </select>
        <select aria-label="Show" value={only} onChange={(e) => setOnly(e.target.value)} className={fieldCls}>
          <option value="">In use</option>
          <option value="waiting">Waiting for me</option>
          <option value="review">Due for review</option>
          {data.manage ? <option value="withdrawn">Withdrawn</option> : null}
        </select>
      </div>
      {rows.length ? (
        <ul className="flex flex-col divide-y rounded-2xl border bg-card">
          {rows.map((r) => (
            <li key={r.id}>
              <Link href={`/documents/${r.id}`} className="flex flex-col gap-1.5 p-4 hover:bg-secondary/50">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-primary wrap-anywhere">{r.number}</span>
                  {r.current ? <Tag tone="ok">Version {r.current}</Tag> : <Tag>No approved version yet</Tag>}
                  {r.open ? (
                    <>
                      <span className="text-sm text-muted-foreground">Version {r.open.version}:</span> <VersionTag status={r.open.status} />
                    </>
                  ) : null}
                  {r.reviewDue && !r.withdrawn ? <Tag tone="late">Due for review</Tag> : null}
                  {r.withdrawn ? <Tag tone="cancelled">Withdrawn</Tag> : null}
                </span>
                <span className="text-base wrap-anywhere">{r.title}</span>
                <span className="text-sm text-muted-foreground wrap-anywhere">
                  {r.type} · {r.dept} · Owner: {r.owner}
                  {r.reviewOn ? ` · Review: ${formatDate(r.reviewOn)}` : ""}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="rounded-2xl border bg-card p-6 text-muted-foreground">{data.rows.length ? "No document matches." : "No documents yet."}</p>
      )}
      {adding ? <DocumentFormDialog id={null} value={{ number: "", title: "", typeId: "", deptCode: "", ownerId: "", reviewOn: "" }} types={data.types} depts={data.depts} people={data.people} onClose={() => setAdding(false)} onCreated={(id) => router.push(`/documents/${id}`)} /> : null}
    </div>
  );
}
