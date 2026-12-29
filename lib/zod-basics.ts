import { z } from "zod";

/** The two input checks most server actions share (kept here so a plain unit test can use the same schemas as the actions). */
export const uuid = z.string().uuid();
export const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { message: "Please choose a date." });
