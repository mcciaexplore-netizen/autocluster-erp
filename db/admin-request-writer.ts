/**
 * Admin's maintenance requests (Module 10, part 1, stage A6): the lists of categories and places, raising a request, the Admin department's updates (In
 * progress, Done with the action taken and the date, Cancelled with a reason), a person cancelling their own request while it is still Open, and the reading
 * for the page. Nothing is ever deleted. A bell notice goes to the Admin people when a request is raised and to the person who raised it when it is Done or
 * Cancelled by someone else. Who may do what is decided by the caller (lib/actions/admin-requests.ts); the writer checks the request's own rules. Kept free of
 * Next.js imports.
 */
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { isRequestStatus, nextStatuses, requestNo, REQUEST_LIST_NAME_MAX, REQUEST_TITLE_MAX, STARTING_REQUEST_CATEGORIES, STATUS_LABEL, type RequestStatus } from "../lib/admin/requests";
import { ADM_LIMIT, cleanLine, cleanText, isIsoDay } from "../lib/admin/rules";
import { todayInIndia } from "../lib/tickets";
import { admLog, checkAdmFiles, needReason, told, uuidLike } from "./admin-common";
import { ADMIN_NOTICE_KIND, adminPeople } from "./admin-jobs";
import type { DB, Tx } from "./client";
import { sendNotices } from "./notice-writer";
import { UserFacingError } from "./quote-writer";
import { admHistory, admRequestLists, admRequests } from "./schema-admin";
import { nameOf } from "./admin-common";

const lineOf = (v: unknown, max: number, what: string) => told(() => cleanLine(v, max, what));
const textOf = (v: unknown, max: number, what: string) => told(() => cleanText(v, max, what));

export type ListKind = "CATEGORY" | "PLACE";
const KIND_WORD: Record<ListKind, string> = { CATEGORY: "category", PLACE: "place" };

// ---- The lists ------------------------------------------------------------------------------------------------------------------

export interface RequestListInput {
  id?: string;
  name: string;
  isActive: boolean;
}

/** Adds or changes an entry of the categories or the places. Never deleted: switched off instead. A name is used once in a list, capitals ignored. */
export async function saveRequestListEntry(db: DB, userId: string, kind: ListKind, input: RequestListInput): Promise<{ id: string }> {
  const word = KIND_WORD[kind];
  const name = lineOf(input.name, REQUEST_LIST_NAME_MAX, `the name of the ${word}`);
  if (!name) throw new UserFacingError(`Please give the ${word} a name.`);
  return db.transaction(async (tx) => {
    const [same] = await tx.select({ id: admRequestLists.id }).from(admRequestLists).where(and(eq(admRequestLists.kind, kind), sql`lower(${admRequestLists.name}) = lower(${name})`));
    if (same && same.id !== input.id) throw new UserFacingError(`There is already a ${word} with this name. Please choose another name.`);
    if (!input.id) {
      const [made] = await tx.insert(admRequestLists).values({ kind, name, isActive: true, createdBy: userId }).returning({ id: admRequestLists.id });
      await admLog(tx, { kind: "request_list", id: made.id }, "added", `Added the ${word} "${name}" to the maintenance requests.`, userId);
      return made;
    }
    if (!uuidLike(input.id)) throw new UserFacingError(`That ${word} could not be found.`);
    const [cur] = await tx.select().from(admRequestLists).where(and(eq(admRequestLists.id, input.id), eq(admRequestLists.kind, kind))).for("update");
    if (!cur) throw new UserFacingError(`That ${word} could not be found.`);
    const parts: string[] = [];
    if (cur.name !== name) parts.push(`name "${cur.name}" to "${name}"`);
    if (cur.isActive !== !!input.isActive) parts.push(input.isActive ? "made active again" : `made inactive (no new request can use it; the old ones keep it)`);
    if (!parts.length) return { id: cur.id };
    await tx.update(admRequestLists).set({ name, isActive: !!input.isActive, updatedAt: new Date() }).where(eq(admRequestLists.id, cur.id));
    await admLog(tx, { kind: "request_list", id: cur.id }, "changed", `Changed the ${word}: ${parts.join("; ")}.`, userId);
    return { id: cur.id };
  });
}

/** Adds the starting categories to a database that has none of them (one built from the schema alone). Only adds: a name already there, in any capitals, is left as it is. */
export async function ensureRequestCategories(db: DB | Tx): Promise<number> {
  const added = await db
    .insert(admRequestLists)
    .values(STARTING_REQUEST_CATEGORIES.map((name) => ({ kind: "CATEGORY", name })))
    .onConflictDoNothing()
    .returning({ id: admRequestLists.id });
  return added.length;
}

// ---- Raising a request ----------------------------------------------------------------------------------------------------------

export interface RaiseRequestInput {
  categoryId: string;
  /** null = no place chosen. */
  placeId: string | null;
  whereText: string;
  title: string;
  description: string;
  fileId: string | null;
}

async function listEntry(tx: DB | Tx, id: string, kind: ListKind): Promise<{ id: string; name: string; isActive: boolean }> {
  const word = KIND_WORD[kind];
  if (!uuidLike(id)) throw new UserFacingError(`Please choose the ${word}.`);
  const [row] = await tx.select().from(admRequestLists).where(and(eq(admRequestLists.id, id), eq(admRequestLists.kind, kind)));
  if (!row) throw new UserFacingError(`That ${word} could not be found. Please choose it again.`);
  return row;
}

/** Raises a request: it starts Open, the Admin people get a bell notice, and the first line of its History says who raised it. */
export async function raiseRequest(db: DB, userId: string, input: RaiseRequestInput): Promise<{ id: string; no: number }> {
  const title = lineOf(input.title, REQUEST_TITLE_MAX, "the title");
  if (title.length < 3) throw new UserFacingError("Please say in a few words what the request is about.");
  const description = textOf(input.description, ADM_LIMIT.text, "the details");
  const whereText = lineOf(input.whereText, ADM_LIMIT.short, "the place");
  const fileId = input.fileId || null;
  const made = await db.transaction(async (tx) => {
    const category = await listEntry(tx, input.categoryId, "CATEGORY");
    if (!category.isActive) throw new UserFacingError("This category is no longer in use. Please choose another.");
    const place = input.placeId ? await listEntry(tx, input.placeId, "PLACE") : null;
    if (place && !place.isActive) throw new UserFacingError("This place is no longer in use. Please choose another.");
    await checkAdmFiles(tx, [fileId], "That photo or file could not be found. Please upload it again.");
    const byName = await nameOf(tx, userId);
    const [row] = await tx
      .insert(admRequests)
      .values({ categoryId: category.id, placeId: place?.id ?? null, whereText, title, description, fileId, raisedBy: userId, raisedByName: byName })
      .returning({ id: admRequests.id, no: admRequests.no });
    await admLog(tx, { kind: "request", id: row.id }, "raised", `${byName} raised request ${requestNo(row.no)}: ${title} (${category.name}${place ? `, ${place.name}` : ""}).`, userId);
    return { ...row, title, category: category.name };
  });
  // After commit: a notice never undoes the request.
  const people = (await adminPeople(db)).filter((p) => p !== userId);
  await sendNotices(
    db,
    ADMIN_NOTICE_KIND,
    people.map((p) => ({ userId: p, title: `New request ${requestNo(made.no)}: ${made.title}`, body: `A ${made.category.toLowerCase()} request was raised. Open it, then update it as it is done.`, link: "/admin-requests", key: `request-raised:${made.id}` })),
  );
  return { id: made.id, no: made.no };
}

// ---- Updating and cancelling ----------------------------------------------------------------------------------------------------

export interface UpdateRequestInput {
  status: string;
  /** What was done (needed for Done; a note for In progress). */
  actionTaken: string;
  /** The date it was done (Done only): today when left empty. */
  doneOn: string;
}

async function tellRaiser(db: DB | Tx, r: { id: string; no: number; title: string; raisedBy: string | null }, status: RequestStatus, byUserId: string): Promise<void> {
  if (!r.raisedBy || r.raisedBy === byUserId) return;
  await sendNotices(db, ADMIN_NOTICE_KIND, [
    { userId: r.raisedBy, title: `Request ${requestNo(r.no)} is ${STATUS_LABEL[status].toLowerCase()}`, body: r.title, link: "/admin-requests", key: `request-closed:${r.id}:${status}` },
  ]);
}

/** The Admin department moves a request along. Done needs the action taken (what was done) and the date; Cancelled needs a reason. */
export async function updateRequest(db: DB, userId: string, id: string, input: UpdateRequestInput, reason: string, today: string = todayInIndia()): Promise<{ changed: boolean }> {
  if (!uuidLike(id)) throw new UserFacingError("That request could not be found.");
  if (!isRequestStatus(input.status)) throw new UserFacingError("Please choose what to do with the request.");
  const to: RequestStatus = input.status;
  const note = textOf(input.actionTaken, ADM_LIMIT.text, "the action taken");
  const out = await db.transaction(async (tx) => {
    const [cur] = await tx.select().from(admRequests).where(eq(admRequests.id, id)).for("update");
    if (!cur) throw new UserFacingError("That request could not be found.");
    const from = cur.status as RequestStatus;
    if (from === to && to !== "IN_PROGRESS") throw new UserFacingError(`This request is already ${STATUS_LABEL[from].toLowerCase()}.`);
    if (from !== to && !nextStatuses(from).includes(to)) throw new UserFacingError(from === "DONE" || from === "CANCELLED" ? `This request is ${STATUS_LABEL[from].toLowerCase()} and cannot be opened again. Please raise a new one.` : `A request that is ${STATUS_LABEL[from].toLowerCase()} cannot be set to ${STATUS_LABEL[to].toLowerCase()}.`);
    let doneOn: string | null = null;
    if (to === "DONE") {
      if (note.length < 5) throw new UserFacingError("Please write what was done (the action taken, at least a few words) before marking the request Done.");
      doneOn = input.doneOn || today;
      if (!isIsoDay(doneOn)) throw new UserFacingError("Please choose the date it was done.");
      if (doneOn > today) throw new UserFacingError("The date it was done cannot be in the future.");
      if (doneOn < todayInIndia(cur.raisedAt)) throw new UserFacingError("The date it was done cannot be before the request was raised.");
    }
    if (to === "IN_PROGRESS" && from === "IN_PROGRESS" && !note) throw new UserFacingError("Please write the update, or choose another action.");
    const why = to === "CANCELLED" ? needReason(reason) : null;
    const nextNote = to === "CANCELLED" || note === "" ? cur.actionTaken : note;
    await tx.update(admRequests).set({ status: to, actionTaken: nextNote, doneOn: to === "DONE" ? doneOn : cur.doneOn, updatedAt: new Date() }).where(eq(admRequests.id, id));
    const detail =
      from === to
        ? `Update on ${requestNo(cur.no)}: ${note}`
        : `${requestNo(cur.no)} changed from ${STATUS_LABEL[from]} to ${STATUS_LABEL[to]}.${note && to !== "CANCELLED" ? ` Action taken: ${note}` : ""}${to === "DONE" ? ` Done on ${doneOn}.` : ""}`;
    await admLog(tx, { kind: "request", id }, to === "DONE" ? "done" : to === "CANCELLED" ? "cancelled" : "updated", detail, userId, why);
    return { cur, to };
  });
  if (out.to === "DONE" || out.to === "CANCELLED") await tellRaiser(db, { id: out.cur.id, no: out.cur.no, title: out.cur.title, raisedBy: out.cur.raisedBy }, out.to, userId);
  return { changed: true };
}

/** A person cancels a request they raised themselves, while it is still Open (once the Admin department has started, they ask the department). A reason is needed. */
export async function cancelOwnRequest(db: DB, userId: string, id: string, reason: string): Promise<{ changed: boolean }> {
  if (!uuidLike(id)) throw new UserFacingError("That request could not be found.");
  const why = needReason(reason);
  return db.transaction(async (tx) => {
    const [cur] = await tx.select().from(admRequests).where(eq(admRequests.id, id)).for("update");
    if (!cur || cur.raisedBy !== userId) throw new UserFacingError("That request could not be found among the requests you raised.");
    if (cur.status !== "OPEN") throw new UserFacingError(`This request is ${STATUS_LABEL[cur.status as RequestStatus].toLowerCase()}, so it can no longer be cancelled from here. Please ask the Admin department.`);
    await tx.update(admRequests).set({ status: "CANCELLED", updatedAt: new Date() }).where(eq(admRequests.id, id));
    await admLog(tx, { kind: "request", id }, "cancelled", `${requestNo(cur.no)} was cancelled by the person who raised it.`, userId, why);
    return { changed: true };
  });
}

// ---- Reading -------------------------------------------------------------------------------------------------------------------

export interface RequestRow {
  id: string;
  no: number;
  categoryId: string;
  category: string;
  placeId: string | null;
  place: string;
  whereText: string;
  title: string;
  description: string;
  status: RequestStatus;
  actionTaken: string;
  doneOn: string | null;
  fileId: string | null;
  raisedBy: string | null;
  raisedByName: string;
  raisedAt: string;
  history: { id: number; detail: string; reason: string | null; by: string; at: string }[];
}

/** The requests, newest first: all of them, or only those one person raised. `open` leaves out the Done and Cancelled ones. */
export async function requestRows(db: DB | Tx, opts: { raisedBy?: string; onlyOpen?: boolean } = {}): Promise<RequestRow[]> {
  const cond = [opts.raisedBy ? eq(admRequests.raisedBy, opts.raisedBy) : undefined, opts.onlyOpen ? inArray(admRequests.status, ["OPEN", "IN_PROGRESS"]) : undefined].filter((c): c is NonNullable<typeof c> => !!c);
  const place = db.$with("place").as(db.select({ id: admRequestLists.id, name: admRequestLists.name }).from(admRequestLists));
  const rows = await db
    .with(place)
    .select({ r: admRequests, category: admRequestLists.name, place: place.name })
    .from(admRequests)
    .innerJoin(admRequestLists, eq(admRequestLists.id, admRequests.categoryId))
    .leftJoin(place, eq(place.id, admRequests.placeId))
    .where(cond.length ? and(...cond) : undefined)
    .orderBy(desc(admRequests.raisedAt));
  const ids = rows.map((x) => x.r.id);
  const history = ids.length ? await db.select().from(admHistory).where(and(eq(admHistory.entityKind, "request"), inArray(admHistory.entityId, ids))).orderBy(asc(admHistory.id)) : [];
  return rows.map(({ r, category, place: placeName }) => ({
    id: r.id,
    no: r.no,
    categoryId: r.categoryId,
    category,
    placeId: r.placeId,
    place: placeName ?? "",
    whereText: r.whereText,
    title: r.title,
    description: r.description,
    status: r.status as RequestStatus,
    actionTaken: r.actionTaken,
    doneOn: r.doneOn,
    fileId: r.fileId,
    raisedBy: r.raisedBy,
    raisedByName: r.raisedByName,
    raisedAt: r.raisedAt.toISOString(),
    history: history.filter((h) => h.entityId === r.id).map((h) => ({ id: h.id, detail: h.detail, reason: h.reason, by: h.byName, at: h.at.toISOString() })),
  }));
}
