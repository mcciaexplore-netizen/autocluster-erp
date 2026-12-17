import type { Metadata, Viewport } from "next";
import { ConfirmProvider } from "@/components/attendance/host/ConfirmDialog";
import { Toaster } from "@/components/attendance/host/Toast";
import { THEME_SCRIPT, ThemeController } from "@/components/attendance/pwa/Theme";
import "@/components/attendance/attendance-theme.css";
import "./attendance.css";

/** Attendance installs as its own app (manifest /attendance/manifest.json, service worker /attendance-sw.js). */
export const metadata: Metadata = {
  title: "Attendance",
  manifest: "/attendance/manifest.json",
  appleWebApp: { capable: true, title: "Attendance", statusBarStyle: "default" },
  icons: { apple: "/icons/attendance-180.png" },
};

// Pinch-zoom stays on (people who need larger text can still zoom); inputs are 16px on phones, so iPhones do not zoom in on a tapped field.
// The browser bar: green, or black when the device is in dark mode (a choice made in Profile overrides it: Theme.tsx).
export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#16A34A" },
    { media: "(prefers-color-scheme: dark)", color: "#000000" },
  ],
  colorScheme: "light dark",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

// The browser's install offer can come before the page has loaded its scripts: keep it so the install buttons can use it (AttPwa.tsx and
// useInstallApp.ts read window.__attInstall).
const INSTALL_SCRIPT = `window.addEventListener("beforeinstallprompt",function(e){e.preventDefault();window.__attInstall=e;window.dispatchEvent(new Event("att-install-ready"));});`;

/**
 * Attendance is two sections, each with its own layout: (staff) at /attendance (check in/out, leave, time, more) and admin/ (Attendance
 * Admin, for HR). This wrapper is the one .att-root element every Attendance style is scoped to (so nothing changes an ERP page), applies
 * dark mode to it (components/attendance/pwa/Theme.tsx), and provides the toasts and confirm dialogs. It reads nothing about the person:
 * who is signed in is checked by each section's layout and page (lib/attendance/dal.ts).
 */
export default function AttendanceRootLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="att-root" suppressHydrationWarning>
      {/* Dark mode before the first paint (the person's choice, else the device's setting): no white flash. */}
      <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      <script dangerouslySetInnerHTML={{ __html: INSTALL_SCRIPT }} />
      <ThemeController />
      <Toaster>
        <ConfirmProvider>{children}</ConfirmProvider>
      </Toaster>
    </div>
  );
}
