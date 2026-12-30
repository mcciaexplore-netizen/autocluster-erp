/** Who does each part of the work: the lab or a vendor (the approved feasibility form decides). */
export function PartsList({ parts }: { parts: { text: string; withVendor: boolean }[] }) {
  if (!parts.length) return null;
  return (
    <ul className="divide-y rounded-xl border text-sm">
      {parts.map((p, i) => (
        <li key={i} className="flex flex-wrap items-center justify-between gap-2 p-2.5">
          <span className="min-w-0 whitespace-pre-line wrap-anywhere">{p.text}</span>
          <span className={`rounded-full border px-2 py-0.5 text-xs font-medium ${p.withVendor ? "border-teal-300 bg-teal-50 text-teal-900" : "border-sky-300 bg-sky-50 text-sky-950"}`}>{p.withVendor ? "Vendor" : "In-house"}</span>
        </li>
      ))}
    </ul>
  );
}
