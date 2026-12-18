/**
 * The Who's Who of the AutoCluster website (https://www.autoclusterpune.org/about/whos-who) as a plan for HR Studio: which people, in
 * which department, with which address, and what has to be said in their notes. Pure rules, no database: the data file
 * (scripts/hrstudio/data/autocluster-whos-who.json, copied unchanged from the page) goes in, a plan comes out. Applying the plan to a
 * workspace is whos-who-apply.ts; the command is scripts/hrstudio/import-whos-who.mts. See ACDRI-PEOPLE-IMPORT.md.
 *
 * The rules (from the request, in short):
 *  - one person per name, however many sections list them; their home department is the FIRST section they are listed in, their
 *    designation and phone are those of that first listing; the other sections go in the note ("Also listed under ...");
 *  - an employee's email in HR Studio is optional but, when given, unique; the website gives several people the same mailbox. The owner
 *    of a shared mailbox is the first person listed for it without a "via"; everyone else on that mailbox is a sharer: they are
 *    imported with an EMPTY email (nothing is made up, no alias), and the note says which mailbox they share. A personal address can
 *    be filled in later from a file (applyEmailOverrides, the --emails option);
 *  - a person who is the only one on a mailbox gets it even when the site lists them "via" a colleague (the "via" is about whose
 *    contact is shown, not whose mailbox it is); a person with several own addresses gets the first listed, the others go in the note.
 */

export interface Listing {
  listing: number;
  name: string;
  designation: string;
  department: string;
  email: string;
  phone: string;
  via: string | null;
}
export interface WhosWhoFile {
  _comment?: string;
  source: string;
  readOn: string;
  departmentsInPageOrder: string[];
  listings: Listing[];
}

export interface PlannedPerson {
  /** Normalised name (lower case, single spaces): how people are told apart. */
  key: string;
  name: string;
  designation: string;
  phone: string;
  /** The first section the person is listed in. */
  homeDepartment: string;
  /** Every section the person is listed in, in page order (home first). */
  sections: string[];
  listingNumbers: number[];
  /** The person's own address: null when the website gives them only a shared mailbox (they are then imported with an empty email). */
  email: string | null;
  /** Own addresses beyond `email` (a person who heads several sections can have one per section). */
  otherAddresses: string[];
  /** Mailboxes the person shares with the colleague who holds them. */
  shared: { address: string; heldBy: string }[];
  /** Colleagues the website lists the person "via". */
  via: string[];
  /** Differences between the person's own listings (never in the current data; kept honest if the page changes). */
  otherDesignations: { designation: string; section: string }[];
  otherPhones: string[];
  /** The sentences for the note, without the source line and the joining-date line (those depend on the run). */
  noteLines: string[];
  /** Set when an address was supplied (a file) for a person the website gives only a shared mailbox. */
  emailSuppliedByHr: boolean;
}

export interface Plan {
  departments: string[];
  people: PlannedPerson[];
  listingCount: number;
  /** Listings per department, as the page shows them (a person who heads several sections counts in each). */
  countsAsListed: Record<string, number>;
  /** People per home department (each person once). */
  countsByHome: Record<string, number>;
  /** People who have no personal address of their own: imported with an empty email (the shared mailbox is in their note). */
  withoutEmail: PlannedPerson[];
}

export const normalName = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();
export const cleanText = (value: string) => value.trim().replace(/\s+/g, " ");
const lower = (value: string) => value.trim().toLowerCase();

export function sentence(text: string) {
  return /[.!?]$/.test(text) ? text : `${text}.`;
}

/** Reads the data file's own consistency: every listing names a department the page lists, nothing is blank. */
export function checkFile(file: WhosWhoFile): string[] {
  const problems: string[] = [];
  const known = new Set(file.departmentsInPageOrder);
  if (new Set(file.departmentsInPageOrder.map(lower)).size !== file.departmentsInPageOrder.length) problems.push("The department list has duplicates.");
  for (const l of file.listings) {
    if (!known.has(l.department)) problems.push(`Listing ${l.listing}: "${l.department}" is not one of the page's departments.`);
    for (const field of ["name", "designation", "email", "phone"] as const)
      if (!String(l[field] ?? "").trim()) problems.push(`Listing ${l.listing}: ${field} is blank.`);
  }
  return problems;
}

export function planWhosWho(file: WhosWhoFile): Plan {
  const order = new Map(file.departmentsInPageOrder.map((d, i) => [d, i]));
  const listings = [...file.listings].sort((a, b) => a.listing - b.listing);

  // People, in order of first listing.
  const byKey = new Map<string, Listing[]>();
  for (const l of listings) {
    const key = normalName(l.name);
    byKey.set(key, [...(byKey.get(key) ?? []), l]);
  }

  // Mailboxes: who is on each, and who owns it.
  const boxes = new Map<string, { people: string[]; owner: string; firstListing: Map<string, number> }>();
  for (const l of listings) {
    const address = lower(l.email);
    const key = normalName(l.name);
    const box = boxes.get(address) ?? { people: [] as string[], owner: "", firstListing: new Map<string, number>() };
    if (!box.people.includes(key)) {
      box.people.push(key);
      box.firstListing.set(key, l.listing);
    }
    boxes.set(address, box);
  }
  for (const [address, box] of boxes) {
    if (box.people.length === 1) box.owner = box.people[0];
    else {
      const direct = listings.find((l) => lower(l.email) === address && !l.via);
      box.owner = direct ? normalName(direct.name) : box.people[0];
    }
  }
  const displayName = (key: string) => cleanText(byKey.get(key)![0].name);

  const people: PlannedPerson[] = [];
  for (const [key, own] of byKey) {
    const first = own[0];
    const sections = [...new Set(own.map((l) => l.department))].sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0));
    const home = first.department;
    const addresses = [...new Set(own.map((l) => lower(l.email)))];
    const owned = addresses.filter((a) => boxes.get(a)!.owner === key);
    const sharedBoxes = addresses.filter((a) => boxes.get(a)!.owner !== key);
    const via = [...new Set(own.map((l) => l.via).filter((v): v is string => !!v).map(cleanText))];
    const phones = [...new Set(own.map((l) => cleanText(l.phone)))];
    const person: PlannedPerson = {
      key,
      name: cleanText(first.name),
      designation: cleanText(first.designation),
      phone: cleanText(first.phone),
      homeDepartment: home,
      sections: [home, ...sections.filter((s) => s !== home)],
      listingNumbers: own.map((l) => l.listing),
      email: owned[0] ?? null,
      otherAddresses: owned.slice(1),
      shared: sharedBoxes.map((address) => ({ address, heldBy: displayName(boxes.get(address)!.owner) })),
      via,
      otherDesignations: own
        .filter((l) => cleanText(l.designation) !== cleanText(first.designation))
        .map((l) => ({ designation: cleanText(l.designation), section: l.department })),
      otherPhones: phones.slice(1),
      noteLines: [],
      emailSuppliedByHr: false,
    };
    // A shared mailbox is mentioned for the ones who only share; the "via" for the ones who own their address.
    const lines: string[] = [];
    if (person.sections.length > 1) lines.push(`Also listed under: ${person.sections.slice(1).join("; ")}.`);
    if (person.otherAddresses.length) lines.push(`Other addresses on the website: ${person.otherAddresses.join(", ")}.`);
    for (const s of person.shared)
      lines.push(`Shared mailbox: ${s.address} (held by ${s.heldBy}); the website gives no personal email address.`);
    if (person.via.length && person.shared.length === 0) lines.push(`The website lists this person via ${person.via.join(", ")}.`);
    for (const d of person.otherDesignations) lines.push(`Also listed as: ${d.designation} (${d.section}).`);
    if (person.otherPhones.length) lines.push(`Other phone on the website: ${person.otherPhones.join(", ")}.`);
    person.noteLines = lines;
    people.push(person);
  }

  const countsAsListed: Record<string, number> = {};
  const countsByHome: Record<string, number> = {};
  for (const d of file.departmentsInPageOrder) {
    countsAsListed[d] = listings.filter((l) => l.department === d).length;
    countsByHome[d] = people.filter((p) => p.homeDepartment === d).length;
  }
  return {
    departments: [...file.departmentsInPageOrder],
    people,
    listingCount: listings.length,
    countsAsListed,
    countsByHome,
    withoutEmail: people.filter((p) => !p.email),
  };
}

/**
 * Personal addresses supplied by HR for people the website gives only a shared mailbox (file: { "Person Name": "address" }).
 * Only people without an address are given one; an entry for anyone else, for an unknown name, or an address already used is a warning
 * and is ignored. The shared mailbox stays in the person's note (the note does not depend on the file, so a later fill changes only
 * the email).
 */
export function applyEmailOverrides(plan: Plan, overrides: Record<string, string>): { plan: Plan; warnings: string[] } {
  const warnings: string[] = [];
  const used = new Set(plan.people.map((p) => p.email).filter((e): e is string => !!e));
  const wanted = new Map(Object.entries(overrides).map(([name, address]) => [normalName(name), lower(String(address))]));
  const known = new Set(plan.people.map((p) => p.key));
  for (const [key] of wanted) if (!known.has(key)) warnings.push(`The email file names "${key}", who is not in the Who's Who: ignored.`);
  const people = plan.people.map((p) => {
    const address = wanted.get(p.key);
    if (!address) return p;
    if (p.email) {
      warnings.push(`${p.name} already has ${p.email} from the website: the supplied address is ignored.`);
      return p;
    }
    if (used.has(address)) {
      warnings.push(`${p.name}: ${address} is already used by another person: ignored.`);
      return p;
    }
    used.add(address);
    return { ...p, email: address, emailSuppliedByHr: true };
  });
  return {
    plan: { ...plan, people, withoutEmail: people.filter((p) => !p.email) },
    warnings,
  };
}

/** The note text of one person (HR Studio's custom field "Notes", at most 1000 characters). */
export function noteText(p: PlannedPerson, source: { readOn: string }, joiningDate: string): string {
  const lines = [
    `From the website's Who's Who (read ${source.readOn}).`,
    `Joining date is not on the website: set to ${joiningDate}, the date of the import. HR to set the real date.`,
    ...p.noteLines,
  ];
  let out = lines.join(" ");
  if (out.length > 1000) out = `${out.slice(0, 997)}...`;
  return out;
}

/** People whose note says more than the standard two lines (other sections, other addresses, shared mailbox, via ...). */
export const needsExtraNote = (p: PlannedPerson) => p.noteLines.length > 0;
