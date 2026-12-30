/** What the Purchase > Vendor enquiries screens read. Plain data, safe anywhere (dates as text, money in paise). */
import type { EnquiryStatus, Feasible, VendorAskStatus } from "./enquiries";

export interface EnquiryListRow {
  leadId: string;
  leadNo: string;
  title: string;
  companyName: string;
  /** Why it needs a vendor ("Vendor help for some parts: ..."). */
  why: string;
  movedAt: string | null;
  /** Vendor enquiries made (V1, V2, ...), and how many are still open. */
  enquiries: number;
  openEnquiries: number;
  /** Over the open ones: vendors asked, answered, and the number that can do it (fully or in part). */
  asked: number;
  answered: number;
  canDo: number;
}

export interface EnquiryListView {
  rows: EnquiryListRow[];
  canManage: boolean;
}

export interface VendorAnswerRow {
  /** The row of this vendor in this enquiry. */
  id: string;
  vendorId: string;
  vendorName: string;
  vendorEmail: string | null;
  vendorPhone: string | null;
  status: VendorAskStatus;
  sentAt: string | null;
  repliedAt: string | null;
  feasible: Feasible | null;
  pricePaise: number | null;
  leadDays: number | null;
  validTill: string | null;
  remark: string;
  file: { id: string; name: string } | null;
}

export interface VendorEnquiryView {
  id: string;
  no: number;
  ref: string;
  question: string;
  replyBy: string | null;
  status: EnquiryStatus;
  closedNote: string | null;
  createdAt: string;
  createdByName: string;
  /** The design files that go to every vendor of this enquiry. */
  files: { id: string; name: string }[];
  vendors: VendorAnswerRow[];
}

export interface EnquiryPageView {
  /** Who does each part, from the approved feasibility form (empty for an enquiry sent to a vendor before the parts existed). */
  parts: { text: string; withVendor: boolean }[];
  lead: {
    id: string;
    leadNo: string;
    title: string;
    companyName: string;
    open: boolean;
    isOutsourced: boolean;
    why: string | null;
    movedAt: string | null;
    movedByName: string | null;
  };
  enquiries: VendorEnquiryView[];
  /** Active vendors to choose from. */
  vendorChoices: { id: string; name: string }[];
  /** The question to start from: the items of the enquiry written out. */
  draft: string;
  /** May ask vendors, send, record answers, close (Purchase's quotation right). */
  canManage: boolean;
  /** An enquiry can be started now: the enquiry is open and flagged Outsource. */
  canStart: boolean;
}

/** The print copy of one question for one vendor: only what the vendor needs (no customer's name, no price). */
export interface EnquirySheet {
  org: import("@/lib/quotes/sheet").SheetOrg;
  ref: string;
  createdAt: string;
  replyBy: string | null;
  question: string;
  vendorName: string;
  vendorAddress: string | null;
  vendorEmail: string | null;
  /** How many design files go with the question (their names stay out: a name may carry the customer's). */
  fileCount: number;
}

/** What the CRM enquiry page shows about the vendor enquiries: counts only, never a vendor's price. */
export interface EnquirySummary {
  enquiries: number;
  asked: number;
  answered: number;
  canDo: number;
}
