import type { Metadata } from "next";
import "@/components/hrstudio/index.css";
import "@/components/hrstudio/workspace.css";

/**
 * HR Studio (the MCCIA HR Studio, copied into ERP1) opens like every other ERP1 module: inside ERP1's own header and menu, in the same tab.
 * Its styles are scoped to .hrs-root (components/hrstudio/index.css and workspace.css), so nothing outside this route changes.
 */
export const metadata: Metadata = { title: "HR Studio" };

export default function HrLayout({ children }: { children: React.ReactNode }) {
  return children;
}
