/** What the incubatee form sends, shared by the actions that make one. */
import { z } from "zod";

const text = z.string().max(5000);
export const incubateeInput = z.object({ name: text, contactName: text, phone: text, email: text, pan: text, gstin: text, address: text, founders: text, sector: text, stage: text, startupNo: text, about: text, seats: text, joinedOn: text });
