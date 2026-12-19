"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { SIGNED_OUT_MESSAGE } from "@/lib/auth-messages";
import { allow } from "@/lib/auth/guard";
import { moduleOn } from "@/lib/module-switches";
import { addToHrStudio, syncAfterAdd } from "./employee";
import { isIsoDay, todayIST } from "./rules";

/**
 * "Add to HR Studio" for an ERP1 person HR Studio does not know yet (the "ERP modules" tab). Same door as that tab: Attendance Admin (HR)
 * and the ERP Admin. It goes through the one function every other way of adding an employee uses (lib/hr-link/employee.ts), so HR Studio's
 * own validation decides, "already there" is never a second record, and no HR Studio login is created (that stays in HR Studio's Settings &
 * access). Pay is not set: HR does that in HR Studio.
 */
const input = z.object({
  name: z.string().trim().min(1, "Choose a person.").max(200),
  email: z.string().trim().max(200).default(""),
  phone: z.string().trim().min(1, "Enter the phone number: HR Studio needs one.").max(40),
  designation: z.string().trim().min(1, "Enter the designation.").max(120),
  department: z.string().trim().min(1, "Choose the department.").max(120),
  joiningDate: z.string().trim(),
});

export type AddPersonResult = { ok: true; message: string } | { ok: false; error: string };

export async function addErpPersonToHrStudioAction(raw: unknown): Promise<AddPersonResult> {
  // Same as the /hr-hub page: nothing here while HR or Attendance is switched off (Settings > Modules).
  if (!(await moduleOn("hr")) || !(await moduleOn("attendance"))) return { ok: false, error: "HR or Attendance is switched off." };
  const r = await allow(["attendance.admin", "users.manage"]);
  if (!r.ok) return { ok: false, error: r.message === SIGNED_OUT_MESSAGE ? SIGNED_OUT_MESSAGE : r.message };
  const parsed = input.safeParse(raw);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the details." };
  const v = parsed.data;
  const joiningDate = v.joiningDate && isIsoDay(v.joiningDate) ? v.joiningDate : todayIST();
  const added = await addToHrStudio({ name: v.name, email: v.email, phone: v.phone, jobTitle: v.designation, department: v.department, joiningDate, allowBlankEmail: true });
  if (!added.ok) return { ok: false, error: added.message };
  if (added.state === "created") await syncAfterAdd(v.email);
  revalidatePath("/hr-hub");
  return {
    ok: true,
    message: added.state === "already" ? `${added.employeeName} is already in HR Studio.` : `${added.employeeName} was added to HR Studio (${added.department}). Their pay is not set yet: HR does that in HR Studio.`,
  };
}
