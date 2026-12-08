/** Venues > Bookings > Excel: the bookings matching the current filters. Server only (uses exceljs). */
import "server-only";
import ExcelJS from "exceljs";
import type { BookingRow } from "@/lib/venue-bookings-data";
import { BOOKING_STATUS } from "./booking-rules";

const HEADER_FILL: ExcelJS.Fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0B1F3A" } };
const MONEY = '"₹"#,##,##0.00';
const day = (d: string) => new Date(`${d}T00:00:00Z`);

export async function exportBookingsWorkbook(rows: BookingRow[], note: string): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "ERPOne";
  const ws = wb.addWorksheet("Bookings");
  ws.columns = [
    { header: "Booking no.", key: "no", width: 20 },
    { header: "Status", key: "status", width: 24 },
    { header: "Hall", key: "hall", width: 28 },
    { header: "Event starts", key: "start", width: 13, style: { numFmt: "dd/mm/yyyy" } },
    { header: "Event ends", key: "end", width: 13, style: { numFmt: "dd/mm/yyyy" } },
    { header: "Event", key: "event", width: 32 },
    { header: "Company", key: "company", width: 30 },
    { header: "Contact", key: "contact", width: 22 },
    { header: "Mobile", key: "phone", width: 16, style: { numFmt: "@" } },
    { header: "Email", key: "email", width: 28 },
    { header: "Made", key: "source", width: 12 },
    { header: "Total", key: "total", width: 15, style: { numFmt: MONEY } },
    { header: "Paid", key: "paid", width: 15, style: { numFmt: MONEY } },
    { header: "Due", key: "due", width: 15, style: { numFmt: MONEY } },
  ];
  const h = ws.getRow(1);
  h.font = { bold: true, color: { argb: "FFFFFFFF" } };
  h.fill = HEADER_FILL;
  h.height = 24;
  ws.views = [{ state: "frozen", ySplit: 1 }];
  for (const r of rows)
    ws.addRow({
      no: r.bookingNo,
      status: BOOKING_STATUS[r.status].label,
      hall: r.hallName,
      start: day(r.eventStart),
      end: day(r.eventEnd),
      event: r.eventName,
      company: r.companyName,
      contact: r.contactName,
      phone: r.phone,
      email: r.email,
      source: r.source === "WEBSITE" ? "Website" : "Staff",
      total: r.totalPaise / 100,
      paid: r.paidPaise / 100,
      due: Math.max(r.totalPaise - r.paidPaise, 0) / 100,
    });
  ws.addRow([]);
  ws.addRow([note]).font = { italic: true, color: { argb: "FF6B7280" } };
  return new Uint8Array(await wb.xlsx.writeBuffer());
}
