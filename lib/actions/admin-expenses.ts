"use server";

/**
 * Admin's space-wise expenses (Module 10, part 1, stage A4). Adding and changing an expense need admin.manage in the Admin department; the list of heads
 * needs admin.settings. Every action also needs the module switched on. Nothing here deletes anything.
 */
import { z } from "zod";
import { db } from "@/db";
import { addExpense, changeExpense, saveExpenseHead } from "@/db/admin-expense-writer";
import { runAction, uuid } from "@/lib/actions/run-action";
import { runAdmin } from "@/lib/admin/run";

const text = (max: number) => z.string().max(max);

const expenseInput = z.object({ spaceId: uuid.nullable(), headId: uuid, spentOn: text(10), amount: text(40), narration: text(20000), fileId: uuid.nullable() });

export async function addExpenseAction(data: unknown) {
  return runAdmin(async (me) => addExpense(db, me.id, expenseInput.parse(data)), "admin.manage", "add or change expenses");
}

export async function changeExpenseAction(id: string, data: unknown, reason: string) {
  return runAdmin(async (me) => changeExpense(db, me.id, uuid.parse(id), expenseInput.parse(data), text(5000).parse(reason)), "admin.manage", "add or change expenses");
}

export async function saveExpenseHeadAction(data: unknown) {
  return runAction(
    "admin.settings",
    async (me) => saveExpenseHead(db, me.id, z.object({ id: uuid.optional(), name: text(1000), isActive: z.boolean() }).parse(data)),
    { module: "admin" },
  );
}
