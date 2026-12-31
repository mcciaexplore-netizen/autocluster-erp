/** What the programme form sends, shared by the actions that make one. */
import { z } from "zod";
import { day, uuid } from "@/lib/actions/run-action";

const text = z.string().max(5000);
export const realDay = day.refine((v) => !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v, { message: "This date does not exist. Please check it." });
export const programmeInput = z.object({ kind: z.enum(["TRAINING", "VISIT", "AWARENESS"]), title: text, description: text, startsOn: realDay, endsOn: realDay, timing: text, venue: text, seats: z.number({ message: "Please write the number of seats as a whole number, 1 or more." }), payMethod: z.enum(["PERSON", "LUMP"]), fee: text, receiptOnly: z.boolean(), gstApplies: z.boolean(), facultyIds: z.array(uuid).max(50) });
