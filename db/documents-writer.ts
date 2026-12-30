/**
 * Controlled documents (Module 11): the register, and each version's way from the owner to the HOD's check to the Quality Manager's approval.
 * Only one version of a document is current; approving a new one marks the earlier one Superseded. Kept free of Next.js imports.
 */
import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { DOC_LIMIT, latin } from "../lib/documents/rules";
import type { DB, Tx } from "./client";
import { approversOf, checkersOf, docFile, docLog, docPeople, docTypeList, getDocSettings, headsOrAssists, inDept, mayManage, needManage, needReason, tellDoc, words, type DocUser } from "./documents-common";
import { UserFacingError } from "./quote-writer";
import { appUsers, departments } from "./schema";
import { docDocuments, docVersions } from "./schema-documents";

export interface DocumentInput {
  number: string;
  title: string;
  typeId: number;
  deptCode: string | null;
  ownerId: string;
  reviewOn: string | null;
}

async function cleanDocument(tx: Tx, input: DocumentInput, id: string | null) {
  const number = words(input.number, DOC_LIMIT.number, "the document number");
  const title = words(input.title, DOC_LIMIT.title, "the title");
  const type = (await docTypeList(tx)).find((t) => t.id === input.typeId);
  if (!type) throw new UserFacingError("Please choose the document type.");
  if (input.deptCode) {
    const [d] = await tx.select({ code: departments.code }).from(departments).where(eq(departments.code, input.deptCode));
    if (!d) throw new UserFacingError("Please choose the department again.");
  }
  const [owner] = await tx.select({ name: appUsers.fullName, off: appUsers.deactivatedAt }).from(appUsers).where(eq(appUsers.id, input.ownerId));
  if (!owner || owner.off) throw new UserFacingError("Please choose the owner of the document.");
  const [same] = await tx.select({ id: docDocuments.id }).from(docDocuments).where(and(sql`lower(${docDocuments.number}) = lower(${number})`, id ? ne(docDocuments.id, id) : undefined));
  if (same) throw new UserFacingError(`Document number ${number} is already used. Each document has its own number.`);
  return { values: { number, title, typeId: input.typeId, deptCode: input.deptCode, ownerId: input.ownerId, reviewOn: input.reviewOn }, ownerName: owner.name, typeName: type.name };
}

export async function createDocument(db: DB, me: DocUser, input: DocumentInput): Promise<string> {
  return db.transaction(async (tx) => {
    await needManage(tx, me);
    const c = await cleanDocument(tx, input, null);
    const [d] = await tx.insert(docDocuments).values({ ...c.values, createdBy: me.id }).returning({ id: docDocuments.id });
    await docLog(tx, { kind: "document", id: d.id }, "registered", `Registered ${c.values.number}, ${c.values.title} (${c.typeName}, ${c.values.deptCode ?? "common"}). Owner: ${c.ownerName}.`, me.id);
    if (input.ownerId !== me.id) await tellDoc(tx, [input.ownerId], { title: `You own document ${c.values.number}`, body: `${c.values.title}. Add its first version and send it for checking.`, link: `/documents/${d.id}`, key: `owner:${d.id}:${input.ownerId}` });
    return d.id;
  });
}

async function lockDoc(tx: Tx, id: string) {
  const [d] = await tx.select().from(docDocuments).where(eq(docDocuments.id, id)).for("update");
  if (!d) throw new UserFacingError("This document could not be found.");
  return d;
}

export async function updateDocument(db: DB, me: DocUser, id: string, input: DocumentInput) {
  await db.transaction(async (tx) => {
    await needManage(tx, me);
    const before = await lockDoc(tx, id);
    const c = await cleanDocument(tx, input, id);
    const label: Record<string, string> = { number: "number", title: "title", typeId: "type", deptCode: "department", ownerId: "owner", reviewOn: "review date" };
    const shown = async (k: string, v: unknown) => {
      if (v == null) return k === "deptCode" ? "common" : "none";
      if (k === "ownerId") return (await tx.select({ n: appUsers.fullName }).from(appUsers).where(eq(appUsers.id, String(v))))[0]?.n ?? "someone";
      if (k === "typeId") return (await docTypeList(tx)).find((t) => t.id === v)?.name ?? "";
      return String(v);
    };
    const changes: string[] = [];
    for (const [k, v] of Object.entries(c.values)) {
      const old = before[k as keyof typeof c.values];
      if (old !== v) changes.push(`${label[k]} from ${await shown(k, old)} to ${await shown(k, v)}`);
    }
    if (!changes.length) return;
    await tx.update(docDocuments).set({ ...c.values, updatedAt: new Date() }).where(eq(docDocuments.id, id));
    await docLog(tx, { kind: "document", id }, "changed", `Changed ${c.values.number}: ${changes.join("; ")}.`, me.id);
  });
}

/** Takes a document out of use: staff no longer see it. Nothing is deleted, and it can be brought back. */
export async function setWithdrawn(db: DB, me: DocUser, id: string, withdrawn: boolean, reason: string) {
  const why = needReason(reason);
  await db.transaction(async (tx) => {
    await needManage(tx, me);
    const d = await lockDoc(tx, id);
    if (!!d.withdrawnAt === withdrawn) return;
    await tx.update(docDocuments).set({ withdrawnAt: withdrawn ? new Date() : null, withdrawnReason: withdrawn ? why : null, updatedAt: new Date() }).where(eq(docDocuments.id, id));
    await docLog(tx, { kind: "document", id }, withdrawn ? "withdrawn" : "brought back", `${withdrawn ? "Withdrew" : "Brought back"} ${d.number}. Reason: ${why}`, me.id);
  });
}

// ---- Versions ----------------------------------------------------------------------------------------------------------------------------

export interface VersionInput {
  version: string;
  fileId: string;
  sourceFileId: string | null;
  changeNote: string;
}

const OPEN = ["DRAFT", "CHECKING", "APPROVING"];

/** The owner (or the Quality Manager for them) saves the draft of the next version: a new one, or changes to the draft there is. */
export async function saveDraft(db: DB, me: DocUser, documentId: string, input: VersionInput): Promise<string> {
  return db.transaction(async (tx) => {
    const d = await lockDoc(tx, documentId);
    const p = await docPeople(tx);
    if (d.ownerId !== me.id && !mayManage(me, p)) throw new UserFacingError("Only the owner of the document, the Quality Manager and Admin can write a version.");
    if (d.withdrawnAt) throw new UserFacingError("This document is withdrawn. Bring it back before writing a new version.");
    const version = words(input.version, DOC_LIMIT.version, "the version");
    const changeNote = words(input.changeNote, DOC_LIMIT.note, "what changed", false);
    const f = await docFile(tx, input.fileId);
    if (f.mime !== "application/pdf") throw new UserFacingError("The document itself must be a PDF, so a copy can carry its words at the foot. The Word or Excel file can be added beside it.");
    if (input.sourceFileId) await docFile(tx, input.sourceFileId);
    const all = await tx.select().from(docVersions).where(eq(docVersions.documentId, documentId));
    const open = all.find((v) => OPEN.includes(v.status));
    if (open && open.status !== "DRAFT") throw new UserFacingError(`Version ${open.version} is being checked or approved. It can be changed only after it is sent back.`);
    if (all.some((v) => v.id !== open?.id && v.version.toLowerCase() === version.toLowerCase())) throw new UserFacingError(`Version ${version} of this document already exists. Please give the new one its own version.`);
    const [u] = await tx.select({ n: appUsers.fullName }).from(appUsers).where(eq(appUsers.id, me.id));
    const values = { version, fileId: input.fileId, sourceFileId: input.sourceFileId, changeNote, writtenBy: me.id, writtenByName: u?.n ?? "", writtenAt: new Date() };
    const [v] = open ? await tx.update(docVersions).set(values).where(eq(docVersions.id, open.id)).returning() : await tx.insert(docVersions).values({ documentId, ...values }).returning();
    await docLog(tx, { kind: "document", id: documentId }, open ? "draft changed" : "draft added", `${open ? "Changed" : "Added"} the draft of version ${version} of ${d.number} (${f.fileName}).${changeNote ? ` What changed: ${changeNote}` : ""}`, me.id);
    return v.id;
  });
}

async function lockVersion(tx: Tx, versionId: string) {
  const [at] = await tx.select({ d: docVersions.documentId }).from(docVersions).where(eq(docVersions.id, versionId));
  if (!at) throw new UserFacingError("This version could not be found.");
  const d = await lockDoc(tx, at.d);
  if (d.withdrawnAt) throw new UserFacingError("This document is withdrawn.");
  const [v] = await tx.select().from(docVersions).where(eq(docVersions.id, versionId));
  return { d, v };
}

export type VersionStep = "SEND" | "CHECK" | "APPROVE" | "RETURN" | "TAKE_BACK";

/** One step of a version: the owner sends it, the HOD checks it, the Quality Manager approves it, either sends it back, or the owner takes it back. */
export async function stepVersion(db: DB, me: DocUser, versionId: string, step: VersionStep, input: { note?: string; reviewOn?: string | null } = {}) {
  await db.transaction(async (tx) => {
    const { d, v } = await lockVersion(tx, versionId);
    const p = await docPeople(tx);
    const [u] = await tx.select({ n: appUsers.fullName }).from(appUsers).where(eq(appUsers.id, me.id));
    const name = u?.n ?? "";
    const now = new Date();
    const link = `/documents/${d.id}`;
    const what = `Version ${v.version} of ${d.number}`;
    const log = (action: string, detail: string) => docLog(tx, { kind: "document", id: d.id }, action, detail, me.id);
    const set = (x: Partial<typeof docVersions.$inferInsert>) => tx.update(docVersions).set(x).where(eq(docVersions.id, v.id));
    const writer = d.ownerId === me.id || v.writtenBy === me.id || mayManage(me, p);
    const people = (ids: (string | null)[]) => [...new Set(ids.filter((x): x is string => !!x && x !== me.id))];
    // Each send is an event of its own, so a version that comes back and is sent again is told about again.
    const event = `${v.id}:${now.getTime()}`;

    if (step === "SEND") {
      if (v.status !== "DRAFT") throw new UserFacingError("This version was already sent for checking.");
      if (!writer) throw new UserFacingError("Only the owner of the document, the Quality Manager and Admin can send it for checking.");
      const to = checkersOf(p, d.deptCode, v.writtenBy);
      if (!to.length || !approversOf(p, v.writtenBy).length) throw new UserFacingError("Nobody else can check and approve this version yet: nobody checks or approves what they wrote. Name the HOD in Settings > Organisation and the Quality Manager in Settings > Documents.");
      await set({ status: "CHECKING", returnedNote: null, checkedBy: null, checkedByName: null, checkedAt: null });
      await log("sent for checking", `${what} was sent for checking.`);
      await tellDoc(tx, to, { title: `${d.number}: please check version ${v.version}`, body: d.title, link, key: `check:${event}` });
      return;
    }
    if (step === "TAKE_BACK") {
      if (v.status !== "CHECKING" && v.status !== "APPROVING") throw new UserFacingError("Only a version that is being checked or approved can be taken back.");
      if (!writer) throw new UserFacingError("Only the owner of the document, the Quality Manager and Admin can take it back.");
      await set({ status: "DRAFT", checkedBy: null, checkedByName: null, checkedAt: null });
      return log("taken back", `${what} was taken back. It is a draft again.`);
    }
    if (v.status !== "CHECKING" && v.status !== "APPROVING") throw new UserFacingError("This version is not waiting for anyone.");
    const checking = v.status === "CHECKING";
    if (step === "CHECK" ? !checking : step === "APPROVE" ? checking : false) throw new UserFacingError(checking ? "This version has to be checked first." : "This version is already checked. It waits for approval.");
    const mine = checking ? checkersOf(p, d.deptCode, v.writtenBy) : approversOf(p, v.writtenBy);
    if (!mine.includes(me.id)) throw new UserFacingError(v.writtenBy === me.id ? "You wrote this version, so somebody else checks and approves it." : checking ? "Only the head of the department can check this version." : "Only the Quality Manager can approve this version.");
    if (step === "RETURN") {
      const why = needReason(input.note);
      await set({ status: "DRAFT", returnedNote: why, checkedBy: null, checkedByName: null, checkedAt: null });
      await log("sent back", `${what} was sent back. What is wrong: ${why}`);
      await tellDoc(tx, people([d.ownerId, v.writtenBy]), { title: `${d.number}: version ${v.version} was sent back`, body: why, link, key: `back:${event}` });
      return;
    }
    if (step === "CHECK") {
      await set({ status: "APPROVING", checkedBy: me.id, checkedByName: name, checkedAt: now });
      await log("checked", `${what} was checked.`);
      await tellDoc(tx, approversOf(p, v.writtenBy), { title: `${d.number}: please approve version ${v.version}`, body: d.title, link, key: `approve:${event}` });
      return;
    }
    const [old] = await tx.update(docVersions).set({ status: "SUPERSEDED", supersededAt: now }).where(and(eq(docVersions.documentId, d.id), eq(docVersions.status, "CURRENT"))).returning({ version: docVersions.version });
    await set({ status: "CURRENT", approvedBy: me.id, approvedByName: name, approvedAt: now, returnedNote: null });
    if (input.reviewOn) await tx.update(docDocuments).set({ reviewOn: input.reviewOn, updatedAt: now }).where(eq(docDocuments.id, d.id));
    await log("approved", `${what} was approved and is current.${old ? ` Version ${old.version} is superseded.` : ""}${input.reviewOn ? ` Next review: ${input.reviewOn}.` : ""}`);
    await tellDoc(tx, people([d.ownerId, v.writtenBy]), { title: `${d.number}: version ${v.version} is approved`, body: "It is the current version now.", link, key: `current:${event}` });
  });
}

/** How many versions wait for this person (the number on the page). */
export async function waitingFor(db: DB | Tx, me: DocUser): Promise<string[]> {
  const p = await docPeople(db);
  const rows = await db.select({ v: docVersions, dept: docDocuments.deptCode, off: docDocuments.withdrawnAt }).from(docVersions).innerJoin(docDocuments, eq(docDocuments.id, docVersions.documentId)).where(inArray(docVersions.status, ["CHECKING", "APPROVING"]));
  return rows.filter((r) => !r.off && (r.v.status === "CHECKING" ? checkersOf(p, r.dept, r.v.writtenBy) : approversOf(p, r.v.writtenBy)).includes(me.id)).map((r) => r.v.documentId);
}

/** Which file of a document this person may take: its row and version, or null when they may not. */
export async function openableVersion(db: DB | Tx, me: DocUser, documentId: string, versionId: string | null, source: boolean) {
  const p = await docPeople(db);
  const [d] = await db.select().from(docDocuments).where(eq(docDocuments.id, documentId));
  if (!d) return null;
  const manage = mayManage(me, p);
  const all = await db.select().from(docVersions).where(eq(docVersions.documentId, documentId));
  const v = versionId ? all.find((x) => x.id === versionId) : all.find((x) => x.status === "CURRENT");
  if (!v) return null;
  const works = manage || (d.ownerId === me.id && !d.withdrawnAt);
  const reads = v.status === "CURRENT" ? !d.withdrawnAt && inDept(me, p, d.deptCode) : v.status === "SUPERSEDED" ? false : !d.withdrawnAt && (headsOrAssists(me, p, d.deptCode) || checkersOf(p, d.deptCode, v.writtenBy).includes(me.id));
  if (!(manage || (works && v.status !== "SUPERSEDED") || (reads && !source))) return null;
  const fileId = source ? v.sourceFileId : v.fileId;
  if (!fileId) return null;
  return { d, v, fileId, stamp: latin((await getDocSettings(db)).stampText) };
}
