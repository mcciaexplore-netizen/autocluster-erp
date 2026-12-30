import { AreaGate } from "@/components/auth/area-gate";
import { DocumentsNav } from "@/components/documents/ui";
import { getDocTabs } from "@/lib/documents-data";

/** Checks who is signed in and what they may see (forbidden() otherwise), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <AreaGate perm="documents.view" module="documents" area="Documents & NABL">
      <Tabs />
      {children}
    </AreaGate>
  );
}

async function Tabs() {
  return <DocumentsNav manage={(await getDocTabs()).manage} />;
}
