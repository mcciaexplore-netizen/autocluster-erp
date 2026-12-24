/**
 * The Management dashboard's cards. A module that has cards writes one file under lib/dashboard/cards and lists it in cards/index.ts; the
 * dashboard itself never changes. A card is a small read-only summary: a few figures and/or a breakdown, with a link to the module's own page.
 */
import type { CurrentUser } from "@/lib/auth/current-user";
import type { Permission } from "@/lib/auth/permissions";
import type { DateRange } from "@/lib/date-ranges";
import type { ModuleKey } from "@/lib/modules";

export type Tone = "late" | "warn" | "good";

export interface Stat {
  label: string;
  value: string;
  /** A short line under the figure ("the 3 oldest are over 10 days"). */
  note?: string;
  tone?: Tone;
  /** The module's own page for this figure. */
  href?: string;
}

export interface BreakdownRow {
  label: string;
  value: number;
  href?: string;
  tone?: Tone;
  /** A colour of its own for this row in a chart (a hex colour); without one, its tone's, else the next in the usual order. */
  colour?: string;
}

export interface CompareRow {
  label: string;
  /** Rupees. */
  actual: number;
  /** Rupees; null when none is set. */
  target: number | null;
  note?: string;
  href?: string;
}

export interface Compare {
  title: string;
  actualLabel: string;
  targetLabel: string;
  /** "over": reaching the target is the goal (revenue). "under": passing it is the warning (spend against a budget). */
  goodWhen: "over" | "under";
  rows: CompareRow[];
}

export interface CardBody {
  stats?: Stat[];
  /** Rows shown as bars with their numbers beneath (a table is always there, too). */
  breakdown?: {
    title: string;
    unit: string;
    rows: BreakdownRow[];
    /** "rupees": the row values are rupees and are written as money. */
    fmt?: "count" | "rupees";
    /** Drawn as a chart above the rows: "donut" for the parts of one whole, "bars" for steps or amounts to compare. None: the rows only. */
    chart?: "donut" | "bars";
  };
  /** Actual figures against a target or budget, in rupees, one bar per row. */
  compares?: Compare[];
  /** Said instead of an empty chart ("No enquiries yet"). */
  empty?: string;
  /** Plain-words footnotes (what a figure means, what is left out for this person). */
  notes?: string[];
}

export interface CardContext {
  me: CurrentUser;
  range: DateRange;
  /** Today in India, as an ISO date. */
  today: string;
  /** null: every department; otherwise only these (a head of department or assistant manager sees their own). */
  depts: string[] | null;
  fyStartMonth: number;
}

export interface DashboardCard {
  key: string;
  module: ModuleKey;
  title: string;
  /** One sentence: what the figures are. */
  description: string;
  /** The viewer needs any one of these (the module's own view right). The card also checks again when it loads. */
  needs: Permission[];
  /** Can this card limit itself to a list of departments? A card that cannot is not shown to a person limited to their own departments. */
  byDepartment: boolean;
  /** Does the card use the date filter? A card about "now" (stock under minimum) says so and ignores it. */
  usesRange: boolean;
  load(ctx: CardContext): Promise<CardBody>;
}
