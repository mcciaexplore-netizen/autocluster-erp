/** The follow-up notes of an invoice: the ways of following up, and the limit of a note. Plain: safe in the browser, the server and the tests. */
export const FOLLOW_UP_METHODS = { CALL: "Phone call", WHATSAPP: "WhatsApp", EMAIL: "E-mail", VISIT: "Visit", OTHER: "Other" } as const;
export type FollowUpMethod = keyof typeof FOLLOW_UP_METHODS;
export const FOLLOW_UP_NOTE_MAX = 1000;
