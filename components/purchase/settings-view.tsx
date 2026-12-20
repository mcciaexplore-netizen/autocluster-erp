"use client";

import type { PurchaseSettingsView } from "@/lib/purchase/views";
import { ItemMasterImport } from "./item-master-import";

/** Settings > Purchase. Each section shows only for people who may use it; the server checks again on every action. */
export function PurchaseSettings({ data }: { data: PurchaseSettingsView }) {
  return <div className="flex flex-col gap-5">{data.can.import ? <ItemMasterImport choices={data.choices} /> : null}</div>;
}
