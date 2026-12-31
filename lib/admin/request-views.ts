/** What the maintenance requests screens show (Module 10, part 1, stage A6): plain data, no database types. */
import type { BlobEnv } from "@/lib/files";
import type { RequestCounts, RequestStatus } from "./requests";
import type { FileRef } from "./views";

export interface RequestRowView {
  id: string;
  /** ADM-0012. */
  code: string;
  category: string;
  place: string;
  whereText: string;
  title: string;
  description: string;
  status: RequestStatus;
  actionTaken: string;
  doneOn: string | null;
  file: FileRef | null;
  raisedByName: string;
  raisedAt: string;
  /** What this person may do with it. */
  mine: boolean;
  history: { id: number; detail: string; reason: string | null; by: string; at: string }[];
}

export interface RequestsPageData {
  /** The Admin department handles every request; anyone else sees only what they raised. */
  handler: boolean;
  /** May this person raise a request? */
  canRaise: boolean;
  today: string;
  categories: { id: string; name: string }[];
  places: { id: string; name: string }[];
  rows: RequestRowView[];
  counts: RequestCounts;
  uploadEnv: BlobEnv;
}

export interface RequestListsView {
  categories: { id: string; name: string; isActive: boolean; uses: number }[];
  places: { id: string; name: string; isActive: boolean; uses: number }[];
}
