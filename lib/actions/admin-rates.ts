"use server";

/**
 * Admin's rents and electricity (Module 10, part 1, stage A2). Asking for a change of rent or electricity, and withdrawing the request, need
 * admin.rates (Admin and Level 10); the approval is given in My approvals by the people the approval table's row 21 names. Setting electricity up for
 * the first time, and the meter readings, need admin.manage. All of them are limited to the Admin department and to the module being on.
 */
import { z } from "zod";
import { db } from "@/db";
import { addMeterReading, askElectricityChange, askRentChange, correctMeterReading, setupElectricity, withdrawRateChange } from "@/db/admin-rate-writer";
import "@/db/flow-hooks";
import { uuid } from "@/lib/actions/run-action";
import { runAdmin } from "@/lib/admin/run";

const text = (max: number) => z.string().max(max);

const rentChange = z.object({ agreementId: uuid, effectiveFrom: text(10), newRent: text(40), narration: text(5000) });

export async function askRentChangeAction(data: unknown) {
  return runAdmin(async (me) => askRentChange(db, me.id, rentChange.parse(data)), "admin.rates");
}

const electricity = z.object({ agreementId: uuid, mode: text(10), monthlyAmount: text(40), unitRate: text(40) });
const electricityChange = electricity.extend({ effectiveFrom: text(10), narration: text(5000) });

export async function askElectricityChangeAction(data: unknown) {
  return runAdmin(async (me) => askElectricityChange(db, me.id, electricityChange.parse(data)), "admin.rates");
}

export async function withdrawRateChangeAction(rateRequestId: string, reason: string) {
  return runAdmin(async (me) => {
    await withdrawRateChange(db, me.id, uuid.parse(rateRequestId), text(5000).parse(reason));
    return {};
  }, "admin.rates");
}

const setup = electricity.extend({ from: text(10) });

export async function setupElectricityAction(data: unknown) {
  return runAdmin(async (me) => setupElectricity(db, me.id, setup.parse(data)), "admin.manage", "set up electricity");
}

const reading = z.object({ agreementId: uuid, readOn: text(10), reading: text(40), note: text(2000) });

export async function addMeterReadingAction(data: unknown) {
  return runAdmin(async (me) => addMeterReading(db, me.id, reading.parse(data)), "admin.manage", "add or correct meter readings");
}

const correction = z.object({ id: uuid, reading: text(40), reason: text(5000) });

export async function correctMeterReadingAction(data: unknown) {
  return runAdmin(async (me) => {
    return correctMeterReading(db, me.id, correction.parse(data));
  }, "admin.manage", "add or correct meter readings");
}
