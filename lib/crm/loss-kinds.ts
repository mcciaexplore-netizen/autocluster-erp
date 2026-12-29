/**
 * What kind of loss a lost reason is (Settings > CRM > Lost reasons): "not feasible" (we could not do the work), "not converted" (we could,
 * but the customer did not go ahead) or other. The kind sits on the reason, so there is still exactly one Lost stage on the board. A reason
 * made before the kinds existed is "other" until an admin chooses.
 */
export const LOSS_KINDS = ["NOT_FEASIBLE", "NOT_CONVERTED", "OTHER"] as const;
export type LossKind = (typeof LOSS_KINDS)[number];

export const LOSS_KIND_LABEL: Record<LossKind, string> = { NOT_FEASIBLE: "Not feasible", NOT_CONVERTED: "Not converted", OTHER: "Other" };

export const isLossKind = (v: unknown): v is LossKind => typeof v === "string" && (LOSS_KINDS as readonly string[]).includes(v);

/** The kind a reason gets when a new database is set up with the starting reasons. Only those names; a reason an admin adds starts as other. */
export const DEFAULT_LOSS_KIND: Record<string, LossKind> = {
  "Price too high": "NOT_CONVERTED",
  "Chose another provider": "NOT_CONVERTED",
  "No budget": "NOT_CONVERTED",
  "Not interested now": "NOT_CONVERTED",
  "No response": "NOT_CONVERTED",
  "Service not available": "NOT_FEASIBLE",
  Other: "OTHER",
};
