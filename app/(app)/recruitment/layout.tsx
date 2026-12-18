import { ConfirmProvider } from "@/components/recruitment/host/ConfirmDialog";
import { Toaster } from "@/components/recruitment/host/Toast";
import "@/components/recruitment/recruitment-theme.css";

/**
 * Recruitment (/recruitment, for HR and department managers; see lib/recruitment/dal.ts). This wrapper is the one .rec-root element every
 * Recruitment style is scoped to (so nothing changes an ERP page), and provides the toasts and confirm dialogs. It reads nothing about the
 * person: who is signed in is checked by the section's layout and each page. (The App Hub's REC_ENABLED switch is gone: the module is on
 * for whoever holds the permission.)
 */
export default function RecruitmentRootLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="rec-root">
      <Toaster>
        <ConfirmProvider>{children}</ConfirmProvider>
      </Toaster>
    </div>
  );
}
