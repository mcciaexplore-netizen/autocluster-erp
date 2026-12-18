/**
 * What the refund emails talk about (types only, so the database writer and the email sender can share them
 * without one importing the other).
 */

/** The parts of a refund row the emails talk about. */
export interface RefundEmailFacts {
  id: string;
  serialNo: string;
  requestDate: string;
  submittedByName: string;
  submittedByEmail: string;
  payeeName: string;
  natureOfExpenditure: string;
  totalAmount: string | number;
}

export interface RefundAuthorityContact {
  name: string;
  /** null = the authority has no email on file (the email is previewed and a warning is logged). */
  email: string | null;
}
