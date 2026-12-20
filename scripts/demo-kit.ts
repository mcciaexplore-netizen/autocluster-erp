/**
 * The small kit every module demo loader uses, so that each one is safe to run again on a database that already holds data
 * (the shared Preview test database, for one). The rules, for every loader:
 *
 *  - It adds only its own demo rows, and finds what is already there BY NAME (a company, an enquiry title, a vendor), never by a number
 *    that a fresh reset would have made (DMC/EN/..., which a database loaded earlier does not have).
 *  - It never deletes, updates or resets a row it did not make. A setting that already has a value is never overwritten (fill a setting only
 *    while it is empty). A running counter is never lowered.
 *  - A "dry run" looks only: it says what would be added and writes nothing (the runner also opens a read-only database session for it).
 *  - The one-time set-up steps that do touch rows a loader did not make (moving enquiries off the old starter stages, emptying HR Studio first,
 *    opening projects for enquiries confirmed earlier, giving the demo users a branch) run only when `fresh` is set. db:reset and db:seed
 *    set it: they have just wiped the database (or found it empty), so everything in it is theirs.
 */
import type { DB } from "../db/client";

export interface DemoOptions {
  /** Look only: say what would be added and write nothing. */
  dryRun?: boolean;
  /** This database was just emptied (db:reset) or was empty (db:seed): every row in it is the demo's own. */
  fresh?: boolean;
}

export type PieceState = "present" | "added" | "would-add" | "skipped";

export class DemoRun {
  readonly dryRun: boolean;
  readonly fresh: boolean;
  private readonly states = new Map<string, PieceState>();
  private readonly lines: string[] = [];
  counts = { present: 0, added: 0, wouldAdd: 0, skipped: 0 };

  constructor(
    readonly db: DB,
    private readonly say: (m: string) => void = () => {},
    opts: DemoOptions = {},
  ) {
    this.dryRun = !!opts.dryRun;
    this.fresh = !!opts.fresh;
  }

  /** What this run found or did with a piece declared earlier (by key); undefined when nothing declared it. */
  stateOf(key: string): PieceState | undefined {
    return this.states.get(key);
  }
  /** True when the piece is in the database now, or (in a dry run) would be once the run adds it. */
  willHave(key: string): boolean {
    const st = this.states.get(key);
    return st === "present" || st === "added" || st === "would-add";
  }

  note(message: string) {
    this.lines.push(message);
    this.say(message);
  }

  /**
   * One thing a loader adds (a company, a project, a quotation...).
   * `check` is read-only and says whether it is already there; `add` writes it and is never called in a dry run or when it is there.
   * `needs` are the keys of earlier pieces it is built on: when one of them is missing the piece is skipped, and in a dry run a piece
   * whose need is only "would be added" is itself reported as "would add" (it cannot be there yet).
   */
  async piece(key: string, label: string, check: () => Promise<boolean>, add: () => Promise<void>, needs: string[] = []): Promise<PieceState> {
    const set = (st: PieceState, text: string) => {
      this.states.set(key, st);
      if (st === "present") this.counts.present++;
      if (st === "added") this.counts.added++;
      if (st === "would-add") this.counts.wouldAdd++;
      if (st === "skipped") this.counts.skipped++;
      this.note(`  ${st === "present" ? "there   " : st === "added" ? "added   " : st === "would-add" ? "WOULD ADD" : "skipped "} ${label}${text}`);
      return st;
    };
    const missing = needs.filter((k) => !this.willHave(k));
    if (missing.length) return set("skipped", ` (needs ${missing.join(", ")}, which is not there)`);
    const waiting = needs.filter((k) => this.stateOf(k) === "would-add");
    if (waiting.length) return set("would-add", ` (after ${waiting.join(", ")})`);
    if (await check()) return set("present", "");
    if (this.dryRun) return set("would-add", "");
    await add();
    return set("added", "");
  }

  /** A piece this run cannot build because something it stands on is missing (a demo user, a stage): said once, nothing written. */
  skip(key: string, label: string, reason: string): PieceState {
    this.states.set(key, "skipped");
    this.counts.skipped++;
    this.note(`  skipped  ${label} (${reason})`);
    return "skipped";
  }

  /** The sentence a loader ends with: what it did since `from` (a copy of `counts` taken when it began). */
  summary(name: string, from: DemoRun["counts"] = { present: 0, added: 0, wouldAdd: 0, skipped: 0 }): string {
    const c = this.counts;
    const added = c.added - from.added;
    const would = c.wouldAdd - from.wouldAdd;
    const skipped = c.skipped - from.skipped;
    return `${name}: ${this.dryRun ? `${would} would be added` : `${added} added`}, ${c.present - from.present} already there${skipped ? `, ${skipped} skipped` : ""}.`;
  }
}

/**
 * Demo companies by the name the loaders use now, with the names an earlier version of the demo used (renamed in issue #33 because they
 * sounded real). A database loaded back then still has the old names; the loaders treat them as the same company instead of adding a second one.
 */
export const DEMO_COMPANY_ALIASES: Record<string, string[]> = {
  "Demo Auto Lights Pvt Ltd": ["Lumen Auto Lights Pvt Ltd"],
  "Demo Precision Moulds Pvt Ltd": ["Pune Precision Moulds Pvt Ltd"],
  "Demo Auto Components Pvt Ltd": ["Sahyadri Auto Components Pvt Ltd"],
};

/** A loader called the old way, as (db, log), makes its own run: it adds what is missing and touches nothing else. */
export function runFor(db: DB, log: (m: string) => void, run?: DemoRun): DemoRun {
  return run ?? new DemoRun(db, log);
}
