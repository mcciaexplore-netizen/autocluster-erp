/**
 * The checks on what staff type for material in and the returnable challans (Module 5), kept out of the server-action file so a plain test
 * can use the same schemas, and so a wrong input comes back as a sentence a person can act on (Issue #104): "Item 1: Please enter the
 * quantity as a number."
 */
import { z } from "zod";
import { parsePlain, type PlainNames } from "@/lib/plain-zod";
import { day, uuid } from "@/lib/zod-basics";

const qty = z.number().finite();
export const inwardInput = z.object({
  projectId: uuid,
  receivedOn: day,
  receivedBy: uuid.nullable(),
  note: z.string().max(1000),
  items: z.array(z.object({ description: z.string().max(300), quantity: qty, unit: z.string().max(20), returnable: z.boolean(), note: z.string().max(300).optional() })).max(100),
  fileIds: z.array(uuid).max(20).optional(),
});

export const leadInwardInput = inwardInput.omit({ projectId: true }).extend({ leadId: uuid });

export const challanOutInput = z.object({
  projectId: uuid,
  vendorId: uuid.nullable(),
  orderId: uuid.nullable().optional(),
  noOrderReason: z.string().max(500).optional(),
  challanDate: day,
  purpose: z.string().max(300),
  expectedReturnOn: day.nullable(),
  note: z.string().max(1000),
  items: z.array(z.object({ description: z.string().max(300), quantity: qty, unit: z.string().max(20) })).max(100),
});

export const challanInInput = z.object({ outChallanId: uuid, challanDate: day, note: z.string().max(1000), items: z.array(z.object({ outItemId: uuid, quantity: qty })).max(100), reportFileIds: z.array(uuid).max(20).optional() });

export const deliveryInput = z.object({
  projectId: uuid,
  deliveredOn: day,
  sentBy: uuid.nullable(),
  itemsNote: z.string().max(1000),
  note: z.string().max(1000),
  returns: z.array(z.object({ itemId: uuid, quantity: qty })).max(300).optional(),
  sentWithIds: z.array(uuid).max(50).optional(),
});

/** How each field reads in a sentence. */
export const MATERIAL_NAMES: PlainNames = {
  rows: { items: "Item", returns: "Returned item" },
  fields: {
    items: "the items",
    returns: "the returned items",
    itemsNote: "what was sent",
    deliveredOn: "the delivery date",
    orderId: "the purchase order",
    noOrderReason: "the reason",
    description: "the description",
    quantity: "the quantity",
    unit: "the unit",
    note: "the note",
    purpose: "the purpose",
    projectId: "the project",
    leadId: "the enquiry",
    receivedOn: "the date received",
    challanDate: "the challan date",
    expectedReturnOn: "the expected return date",
  },
};

export const parseInward = (input: unknown) => parsePlain(inwardInput, input, MATERIAL_NAMES);
export const parseLeadInward = (input: unknown) => parsePlain(leadInwardInput, input, MATERIAL_NAMES);
export const parseChallanOut = (input: unknown) => parsePlain(challanOutInput, input, MATERIAL_NAMES);
export const parseChallanIn = (input: unknown) => parsePlain(challanInInput, input, MATERIAL_NAMES);
export const parseDelivery = (input: unknown) => parsePlain(deliveryInput, input, MATERIAL_NAMES);
