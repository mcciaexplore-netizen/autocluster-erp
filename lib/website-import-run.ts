/**
 * `npm run website:import`: brings the old website's records into the ERP, once. Safe to run twice:
 * an enquiry already imported (same website reference) and a company already saved are skipped.
 *
 * Reads the website's data folder (`.data`, with db/*.json and uploads/) and/or the old Google Form
 * export (CSV). Enquiries become CRM enquiries (source "Website", department by service, stage by
 * status, attachments uploaded to private storage); companies become saved GST details; job openings
 * become ERP job openings (active ones published, the rest retired; one already there with the same
 * title is skipped). Hall bookings become Venue hire enquiries (bookingAsEnquiry); every enquiry is routed as a new
 * website enquiry would be (Settings > Website).
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { and, eq, inArray } from "drizzle-orm";
import type { DB } from "@/db";
import { crmLostReasons, crmSources, customers, departments, files, gstCompanies, jobOpenings, leads } from "@/db/schema";
import { createLead, moveLead, stagesInOrder } from "@/db/lead-writer";
import { saveGstCompany } from "@/lib/gst-lookup";
import { safeFileName, type BlobEnv } from "@/lib/files";
import { WEBSITE_FILE_TYPES } from "@/lib/website-files";
import { CAREERS_SERVICE_ID } from "@/lib/careers/applications";
import { bookingAsEnquiry, googleFormEnquiries, mapWebsiteEnquiry, type StageSlot, type WebsiteBooking, type WebsiteEnquiry } from "@/lib/website-import";
import { routeFor } from "@/lib/crm/website-routing";

export interface ImportOptions {
  /** The website's data folder (`.data`, or `.data/db` itself). */
  folder?: string;
  /** The Google Form export. */
  csv?: string;
  blobFolder: BlobEnv;
  now: Date;
  dryRun?: boolean;
  /** Stores one attachment; null when file storage isn't set up (attachments are then skipped). */
  upload: ((blobPath: string, bytes: Buffer, contentType: string) => Promise<void>) | null;
  log?: (line: string) => void;
}

export interface ImportSummary {
  enquiries: { added: number; already: number; fromCsv: number; fromBookings: number; skippedRows: number };
  attachments: { added: number; missing: number; skippedNoStorage: number };
  companies: { added: number; updated: number; already: number };
  openings: { added: number; already: number };
  laterPhase: { file: string; records: number; when: string }[];
  problems: string[];
}

interface WebsiteOpening {
  title?: string;
  qualification?: string;
  experience?: string;
  summary?: string;
  vacancies?: number | null;
  active?: boolean;
  createdAt?: string;
}

interface WebsiteUpload {
  token: string;
  storedName: string;
  originalName: string;
  mimeType?: string;
  size?: number;
}
interface WebsiteCompany {
  gstin: string;
  legalName?: string;
  tradeName?: string;
  address?: string;
  state?: string;
  pincode?: string;
  status?: string;
  lastVerifiedAt?: string;
}

/** Finds db/ and uploads/ from whatever folder was given. */
export function websiteFolders(folder: string): { dbDir: string; uploadsDir: string } | null {
  const abs = path.resolve(folder);
  const tries = [
    { dbDir: path.join(abs, "db"), uploadsDir: path.join(abs, "uploads") },
    { dbDir: abs, uploadsDir: path.join(path.dirname(abs), "uploads") },
  ];
  return tries.find((t) => fs.existsSync(t.dbDir) && fs.statSync(t.dbDir).isDirectory() && fs.readdirSync(t.dbDir).some((f) => f.endsWith(".json"))) ?? null;
}

function readJson<T>(dir: string, name: string, problems: string[]): T[] {
  const file = path.join(dir, name);
  if (!fs.existsSync(file)) return [];
  try {
    const data = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!Array.isArray(data)) throw new Error("not a list");
    return data as T[];
  } catch (e) {
    problems.push(`${name} couldn't be read (${e instanceof Error ? e.message : e}); it was skipped.`);
    return [];
  }
}

const LATER: [string, string][] = [
  ["slots.json", "with Venues (phase 5)"],
  ["halls.json", "not imported: the halls are set up in the ERP (only their names are used for the bookings)"],
  ["routing-map.json", "not needed: the routing map is set up in the ERP (phase 3)"],
  ["staff-users.json", "not imported: staff sign in to the ERP with their own ERP accounts"],
  ["audit-log.json", "not imported: the website's history stays with its old data folder"],
];

async function ensureNamed(db: DB, table: typeof crmSources | typeof crmLostReasons, name: string): Promise<string> {
  const [row] = await db.select({ id: table.id }).from(table).where(eq(table.name, name));
  if (row) return row.id;
  const [{ n }] = (await db.execute<{ n: number }>(`select coalesce(max(sort_order), 0)::int as n from ${table === crmSources ? "crm_sources" : "crm_lost_reasons"}`)).rows;
  const [added] = await db.insert(table).values({ name, sortOrder: n + 1 }).returning({ id: table.id });
  return added.id;
}

export async function importWebsiteData(db: DB, o: ImportOptions): Promise<ImportSummary> {
  const log = o.log ?? (() => {});
  const s: ImportSummary = {
    enquiries: { added: 0, already: 0, fromCsv: 0, fromBookings: 0, skippedRows: 0 },
    attachments: { added: 0, missing: 0, skippedNoStorage: 0 },
    companies: { added: 0, updated: 0, already: 0 },
    openings: { added: 0, already: 0 },
    laterPhase: [],
    problems: [],
  };

  // ---- read everything first ----
  let enquiries: WebsiteEnquiry[] = [];
  let uploads: WebsiteUpload[] = [];
  let companies: WebsiteCompany[] = [];
  let openings: WebsiteOpening[] = [];
  let uploadsDir = "";
  if (o.folder) {
    const found = websiteFolders(o.folder);
    if (!found) s.problems.push(`No website data was found in ${o.folder} (expected a folder with db/enquiries.json and the like).`);
    else {
      uploadsDir = found.uploadsDir;
      enquiries = readJson<WebsiteEnquiry>(found.dbDir, "enquiries.json", s.problems);
      uploads = readJson<WebsiteUpload>(found.dbDir, "uploads.json", s.problems);
      companies = readJson<WebsiteCompany>(found.dbDir, "companies.json", s.problems);
      openings = readJson<WebsiteOpening>(found.dbDir, "job-openings.json", s.problems);
      // Hall bookings become Venue hire enquiries (with the hall's name from halls.json).
      const halls = readJson<{ id?: string; slug?: string; name?: string }>(found.dbDir, "halls.json", s.problems);
      const hallNames: Record<string, string> = {};
      for (const h of halls) for (const k of [h.slug, h.id]) if (k && h.name) hallNames[k] = h.name;
      const bookings = readJson<WebsiteBooking>(found.dbDir, "bookings.json", s.problems).map((b) => bookingAsEnquiry(b, hallNames, o.now));
      s.enquiries.fromBookings = bookings.length;
      enquiries = [...enquiries, ...bookings];
      for (const [file, when] of LATER) {
        const n = readJson<unknown>(found.dbDir, file, s.problems).length;
        if (n) s.laterPhase.push({ file, records: n, when });
      }
    }
  }
  if (o.csv) {
    if (!fs.existsSync(o.csv)) s.problems.push(`The Google Form file ${o.csv} wasn't found.`);
    else {
      const g = googleFormEnquiries(fs.readFileSync(o.csv, "utf8"));
      if (g.missingColumns.length) s.problems.push(`The Google Form file has no ${g.missingColumns.join(", ")} column, so it was skipped. Its first row should be the form's headings.`);
      s.enquiries.fromCsv = g.enquiries.length;
      s.enquiries.skippedRows = g.skipped;
      enquiries = [...enquiries, ...g.enquiries];
    }
  }

  // ---- companies → saved GST details ----
  for (const c of companies) {
    const gstin = (c.gstin ?? "").trim().toUpperCase();
    if (!/^\d{2}[A-Z]{5}\d{4}[A-Z]\dZ[A-Z\d]$/.test(gstin)) continue;
    const verified = c.lastVerifiedAt && !Number.isNaN(Date.parse(c.lastVerifiedAt)) ? new Date(c.lastVerifiedAt) : o.now;
    const [had] = await db.select({ at: gstCompanies.lastVerifiedAt }).from(gstCompanies).where(eq(gstCompanies.gstin, gstin));
    if (had && had.at >= verified) {
      s.companies.already++;
      continue;
    }
    if (!o.dryRun) {
      await saveGstCompany(
        db,
        { gstin, legalName: c.legalName ?? "", tradeName: c.tradeName ?? "", address: c.address ?? "", state: c.state ?? "", pincode: c.pincode ?? "", status: c.status ?? "" },
        "website",
        verified,
      );
    }
    if (had) s.companies.updated++;
    else s.companies.added++;
  }

  // ---- job openings (same title already in the ERP: skipped) ----
  const have = new Set((await db.select({ title: jobOpenings.title }).from(jobOpenings)).map((r) => r.title.trim().toLowerCase()));
  let order = (await db.select({ id: jobOpenings.id }).from(jobOpenings)).length;
  for (const j of openings) {
    const title = (j.title ?? "").trim().slice(0, 120);
    if (title.length < 3) continue;
    if (have.has(title.toLowerCase())) {
      s.openings.already++;
      continue;
    }
    have.add(title.toLowerCase());
    s.openings.added++;
    if (o.dryRun) continue;
    const at = j.createdAt && !Number.isNaN(Date.parse(j.createdAt)) ? new Date(j.createdAt) : o.now;
    const live = j.active !== false;
    await db.insert(jobOpenings).values({
      title,
      qualification: (j.qualification ?? "").slice(0, 200),
      experience: (j.experience ?? "").slice(0, 200),
      summary: (j.summary ?? "").slice(0, 1500),
      vacancies: Number.isInteger(j.vacancies) && (j.vacancies as number) > 0 ? j.vacancies : null,
      status: live ? "PUBLISHED" : "RETIRED",
      sortOrder: ++order,
      publishedAt: at,
      retiredAt: live ? null : o.now,
      updatedBy: "Website import",
      createdAt: at,
      updatedAt: o.now,
    });
  }

  // ---- enquiries → CRM ----
  const refs = enquiries.map((e) => e.referenceCode).filter(Boolean);
  const done = new Set(
    refs.length ? (await db.select({ ref: leads.websiteRef }).from(leads).where(inArray(leads.websiteRef, refs))).map((r) => r.ref) : [],
  );
  const todo = enquiries.filter((e) => {
    if (!e.referenceCode) {
      s.problems.push(`An enquiry from ${e.name || "an unnamed visitor"} has no reference, so it was skipped.`);
      return false;
    }
    if (done.has(e.referenceCode)) {
      s.enquiries.already++;
      return false;
    }
    // Job applications are not sales enquiries: they never go into the CRM (only HR and Admin may see them).
    if (e.serviceId === CAREERS_SERVICE_ID) {
      s.problems.push(`Job application ${e.referenceCode} was not imported: applications don't go into the CRM.`);
      return false;
    }
    done.add(e.referenceCode); // the same reference twice in the files: once only
    return true;
  });
  if (!todo.length || o.dryRun) {
    if (o.dryRun) s.enquiries.added = todo.length;
    return s;
  }

  const sourceId = await ensureNamed(db, crmSources, "Website");
  const lostReasonIds = { Spam: await ensureNamed(db, crmLostReasons, "Spam"), Other: await ensureNamed(db, crmLostReasons, "Other") };
  const stages = await stagesInOrder(db);
  const open = stages.filter((x) => x.type === "OPEN");
  const stageFor: Record<StageSlot, string | undefined> = {
    first: open[0]?.id,
    second: (open[1] ?? open[0])?.id,
    lastOpen: open[open.length - 1]?.id,
    won: stages.find((x) => x.type === "WON")?.id,
    lost: stages.find((x) => x.type === "LOST")?.id,
  };
  const depts = new Set((await db.select({ code: departments.code }).from(departments).where(eq(departments.isLab, true))).map((d) => d.code));
  const uploadByToken = new Map(uploads.map((u) => [u.token, u]));

  for (const e of todo) {
    const m = mapWebsiteEnquiry(e, o.now);
    try {
      const route = await routeFor(db, m.topic);
      // Attachments first: stored privately, then linked to the enquiry.
      const attached: { fileId: string; label: string }[] = [];
      for (const a of m.attachments) {
        const u = uploadByToken.get(a.token);
        const onDisk = u && uploadsDir ? path.join(uploadsDir, u.storedName) : "";
        if (!u || !onDisk || !fs.existsSync(onDisk)) {
          s.attachments.missing++;
          continue;
        }
        if (!o.upload) {
          s.attachments.skippedNoStorage++;
          continue;
        }
        const bytes = fs.readFileSync(onDisk);
        const ext = (u.originalName.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? "").toString();
        const type = WEBSITE_FILE_TYPES[ext] ?? u.mimeType ?? "application/octet-stream";
        const blobPath = `${o.blobFolder}/website/import-${createHash("sha256").update(a.token).digest("hex").slice(0, 16)}/${safeFileName(u.originalName)}`;
        await o.upload(blobPath, bytes, type);
        const [f] = await db.insert(files).values({ kind: "WEBSITE", blobPath, fileName: u.originalName.slice(0, 200), size: bytes.length, mime: type, uploadedAt: m.createdAt }).returning({ id: files.id });
        attached.push({ fileId: f.id, label: a.label });
        s.attachments.added++;
      }
      const [customer] = m.gstin
        ? await db.select({ id: customers.id }).from(customers).where(and(eq(customers.gstin, m.gstin))).limit(1)
        : [];
      const lead = await createLead(
        db,
        {
          title: m.title,
          sourceId,
          stageId: stageFor.first ?? null,
          customerId: customer?.id ?? null,
          companyName: m.companyName,
          contactName: m.contactName,
          phone: m.phone,
          email: m.email,
          category: m.category,
          isMcciaMember: m.isMcciaMember,
          // Routed as a new website enquiry would be (Settings > Website), department and default person.
          deptCodes: route.deptCode ? [route.deptCode] : m.dept && depts.has(m.dept) ? [m.dept] : [],
          assignedTo: route.assigneeId,
          notes: m.notes,
        },
        {
          untrusted: true,
          createdAt: m.createdAt,
          createdMessage: `Created via website (imported, reference ${m.ref})`,
          website: { websiteRef: m.ref, websiteTopic: m.topic, websiteDetails: m.details, consentAt: m.consentAt, cameFrom: m.cameFrom, files: attached },
        },
      );
      const target = stageFor[m.stage.slot];
      if (target && target !== lead.stageId) {
        const lostReasonId = m.stage.slot === "lost" ? lostReasonIds[(m.stage.lostReason as "Spam" | "Other") ?? "Other"] : null;
        await moveLead(db, lead.id, target, { lostReasonId, message: `Status on the website: ${e.status}` });
      }
      s.enquiries.added++;
      if (s.enquiries.added % 25 === 0) log(`  ${s.enquiries.added} enquiries added...`);
    } catch (err) {
      s.problems.push(`Enquiry ${m.ref} (${m.companyName}) wasn't imported: ${err instanceof Error ? err.message : err}`);
    }
  }
  return s;
}

/** The summary in plain lines. */
export function importSummaryLines(s: ImportSummary, dryRun = false): string[] {
  const will = dryRun ? "would be " : "";
  const lines = [
    `Enquiries: ${s.enquiries.added} ${will}added, ${s.enquiries.already} already in the ERP${s.enquiries.fromBookings ? ` (including ${s.enquiries.fromBookings} hall booking${s.enquiries.fromBookings === 1 ? "" : "s"}, as Venue hire enquiries)` : ""}${s.enquiries.fromCsv ? ` (${s.enquiries.fromCsv} from the Google Form${s.enquiries.skippedRows ? `, ${s.enquiries.skippedRows} empty rows skipped` : ""})` : ""}.`,
    `Attachments: ${s.attachments.added} ${will}stored${s.attachments.missing ? `, ${s.attachments.missing} not found in the uploads folder` : ""}${s.attachments.skippedNoStorage ? `, ${s.attachments.skippedNoStorage} skipped because file storage isn't set up` : ""}.`,
    `Company details (by GSTIN): ${s.companies.added} ${will}added, ${s.companies.updated} ${will}updated, ${s.companies.already} already up to date.`,
    `Job openings: ${s.openings.added} ${will}added, ${s.openings.already} already in the ERP.`,
  ];
  for (const l of s.laterPhase) lines.push(`${l.file}: ${l.records} record${l.records === 1 ? "" : "s"}, ${l.when}.`);
  for (const p of s.problems) lines.push(`Note: ${p}`);
  return lines;
}
