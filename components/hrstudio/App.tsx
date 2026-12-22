/* eslint-disable */
"use client";
import React, { Suspense, lazy, useEffect, useRef, useState } from "react";
import {
  Layers,
  Users,
  Calendar,
  CreditCard,
  FolderLock,
  Briefcase,
  Award,
  Laptop,
  Network,
  Mail,
  LayoutDashboard,
  Settings,
} from "lucide-react";
import { api, ApiError } from "./api";
import { refreshQuietly } from "./quiet-refresh";
import { WorkspaceShell } from "./components/WorkspaceShell";
import { SessionUser, WorkspaceState } from "./types";
import { awaitingVerification } from "./onboarding";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorMessage, SettingsView } from "./components/AccountViews";
import { Lock } from "lucide-react";
// ERP1 link (HR-LINK-INTEGRATION.md): the Attendance admin screens and the ERP modules overview, shown in a frame as more tabs.
import { useErpLinks } from "../hr-link/useErpLinks";
import { HR_STUDIO_RECRUITMENT_ON } from "./features";
import { withErpTabs, ATTENDANCE_TAB, HUB_TAB, ATTENDANCE_SRC, HUB_SRC } from "../hr-link/tabs";
const ErpEmbed = lazy(() => import("../hr-link/ErpEmbed"));
const DashboardView = lazy(() => import("./components/modules/DashboardView"));
const EmployeesView = lazy(() => import("./components/modules/EmployeesView"));
const LeavesView = lazy(() => import("./components/modules/LeavesView"));
const SuiteView = lazy(() => import("./components/suite/SuiteView"));
const MyProfileView = lazy(() => import("./components/modules/MyProfileView"));
const DocsView = lazy(() => import("./components/modules/DocsView"));
const IDCardView = lazy(() => import("./components/IDCardView"));
const RecruitmentView = lazy(
  () => import("./components/modules/RecruitmentView"),
);
const PerformanceView = lazy(
  () => import("./components/modules/PerformanceView"),
);
const AssetsView = lazy(() => import("./components/modules/AssetsView"));
const OrgChartView = lazy(() => import("./components/modules/OrgChartView"));
const EmailHubView = lazy(() => import("./components/modules/EmailHubView"));

const navigation = [
  { id: "dashboard", label: "Overview", icon: LayoutDashboard, staff: false },
  { id: "employees", label: "Employees", icon: Users, staff: true },
  { id: "profile", label: "My profile", icon: Users, staff: false },
  { id: "leaves", label: "Leave & attendance", icon: Calendar, staff: false },
  {
    id: "payroll",
    label: "Payroll & payslips",
    icon: CreditCard,
    staff: false,
  },
  { id: "operations", label: "HR operations", icon: Briefcase, staff: false },
  { id: "documents", label: "Documents", icon: FolderLock, staff: false },
  { id: "idcard", label: "ID cards", icon: Layers, staff: false },
  { id: "recruitment", label: "Recruitment", icon: Briefcase, staff: true },
  { id: "performance", label: "Performance", icon: Award, staff: true },
  { id: "assets", label: "Assets", icon: Laptop, staff: true },
  { id: "orgchart", label: "Departments", icon: Network, staff: true },
  { id: "emailhub", label: "Email", icon: Mail, staff: true },
  { id: "settings", label: "Settings & access", icon: Settings, staff: false },
];
/**
 * ERPOne: Settings > HR opens HR Studio on its set-up screens only (mode "setup"); the HR menu entry opens the daily work, where the
 * owner no longer has "Settings & access" (it is in Settings > HR).
 */
const setupNavigation = [
  { id: "settings", label: "Company & access", icon: Settings, staff: false },
  { id: "configuration", label: "Configuration", icon: Layers, staff: true },
  { id: "integrations", label: "Integrations", icon: Network, staff: true },
  { id: "imports", label: "Import employees", icon: Users, staff: true },
];
const SETUP_SECTIONS = ["configuration", "integrations", "imports"];
const isSetupSection = (key: string) => SETUP_SECTIONS.includes(key);
const isWorkSection = (key: string) => !SETUP_SECTIONS.includes(key);

export default function App({ mode = "work" }: { mode?: "work" | "setup" }) {
  const [user, setUser] = useState<SessionUser | null>(null),
    [workspace, setWorkspace] = useState<WorkspaceState | null>(null);
  const [loading, setLoading] = useState(true),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [tab, setTab] = useState(mode === "setup" ? "settings" : "dashboard");
  const [dismissed, setDismissed] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem("hrstudio-dismissed-notices") || "[]");
    } catch {
      return [];
    }
  });
  // One sign-in: set when ERP1's sign-in is fine but this person has no HR Studio access (message from the server).
  const [noAccess, setNoAccess] = useState("");
  const erpLinks = useErpLinks();
  const [language] = useState(
    () => localStorage.getItem("hrstudio-language") || "",
  );
  const refreshSequence = useRef(0),
    mutationPending = useRef(false),
    // True while the message on screen came from a refresh (opening the page, coming back to the window, Retry), not from something the
    // person did: only such a message is cleared when a later refresh works (Issue #85). A message about a change they made stays.
    errorFromRefresh = useRef(false);
  const showRefreshError = (message: string) => {
    errorFromRefresh.current = true;
    setError(message);
  };
  async function refresh() {
    const sequence = ++refreshSequence.current;
    try {
      const session = await api("/auth/me");
      const state = session.user.mustChangePassword
        ? null
        : await api<WorkspaceState>("/state");
      if (sequence === refreshSequence.current) {
        setUser(session.user);
        setWorkspace(state);
        if (errorFromRefresh.current) {
          errorFromRefresh.current = false;
          setError("");
        }
      }
    } catch (error: any) {
      if (sequence !== refreshSequence.current) return;
      if (error instanceof ApiError && error.status === 401) {
        // The ERP1 sign-in ended: back to ERP1's sign-in, then straight back here.
        window.location.assign("/sign-in?next=%2Fhr");
      } else if (error instanceof ApiError && error.status === 403) {
        setNoAccess(error.message);
        setUser(null);
        setWorkspace(null);
      } else throw error;
    }
  }
  useEffect(() => {
    refresh()
      .catch((error) => showRefreshError(error.message))
      .finally(() => setLoading(false));
  }, []);
  useEffect(() => {
    let gone = false;
    const onFocus = () => {
      // One failed background refresh stays quiet and is tried again; only a second failure shows a message (Issue #85).
      if (user && !mutationPending.current)
        void refreshQuietly(refresh, showRefreshError, { cancelled: () => gone || mutationPending.current });
    };
    window.addEventListener("focus", onFocus);
    return () => {
      gone = true;
      window.removeEventListener("focus", onFocus);
    };
  }, [user?.id]);
  async function mutate(
    path: string,
    method: string,
    body?: any,
  ): Promise<boolean> {
    if (mutationPending.current) return false;
    mutationPending.current = true;
    setBusy(true);
    errorFromRefresh.current = false;
    setError("");
    try {
      await api(path, method, body);
      try {
        await refresh();
      } catch {
        setError(
          "The change was saved, but the screen could not refresh. Refresh before making another change.",
        );
      }
      return true;
    } catch (error: any) {
      errorFromRefresh.current = false;
      setError(error.message);
      if (error.status === 401) window.location.assign("/sign-in?next=%2Fhr");
      if (error.status === 409) await refresh().catch(() => {});
      return false;
    } finally {
      mutationPending.current = false;
      setBusy(false);
    }
  }
  const create = (kind: string, data: any) =>
    mutate(`/records/${kind}`, "POST", data);
  const update = (kind: string, id: string, data: any) =>
    mutate(`/records/${kind}/${id}`, "PATCH", {
      version: ((workspace as any)?.[kind] as any[])?.find((record) => record.id === id)
        ?.version,
      ...data,
    });
  const remove = (kind: string, id: string) =>
    mutate(`/records/${kind}/${id}`, "DELETE", {
      version: ((workspace as any)?.[kind] as any[])?.find((record) => record.id === id)
        ?.version,
    });
  if (loading)
    return <Skeleton className="h-96 rounded-2xl" role="status" aria-label="Opening HR Studio" />;
  if (noAccess)
    return (
      <div className="mx-auto flex max-w-md flex-col items-center gap-4 rounded-2xl border bg-card px-6 py-12 text-center">
        <span className="grid size-14 place-items-center rounded-2xl bg-secondary text-primary">
          <Lock className="size-7" aria-hidden />
        </span>
        <h1 className="font-title text-2xl text-primary">No access</h1>
        <p className="text-muted-foreground">{noAccess}</p>
        {/* ERP1 link: someone with no HR Studio account may still run attendance in ERP1; that opens on its own. */}
        {erpLinks?.attendanceAdmin && (
          <p className="text-sm">
            <a className="font-semibold text-primary underline" href={ATTENDANCE_SRC}>Open Attendance admin</a>
          </p>
        )}
      </div>
    );
  if (!user || !workspace)
    return (
      <div className="space-y-4">
        <ErrorMessage message={error || "Workspace could not load."} />
        <Button
          onClick={() =>
            void refresh().catch((error) => showRefreshError(error.message))
          }
        >
          Retry
        </Button>
      </div>
    );
  const staff = user.accessRole !== "employee",
    allowed = withErpTabs((mode === "setup" ? setupNavigation : navigation).filter(
      (item) =>
        (staff || !item.staff) &&
        (mode === "setup" || item.id !== "settings") &&
        (item.id !== "recruitment" || HR_STUDIO_RECRUITMENT_ON) &&
        (item.id !== "profile" || (!staff && !!user.employeeId)) &&
        (!user.demo || item.id !== "emailhub") &&
        (!workspace.company.suite ||
          ![
            "leaves",
            "payroll",
            "documents",
            "recruitment",
            "performance",
            "assets",
            "emailhub",
          ].includes(item.id) ||
          workspace.company.suite.enabledModules.includes(item.id)),
    ), erpLinks);
  const ownEmployee = !staff
    ? (workspace.employees as any[]).find((e) => e.id === user.employeeId)
    : undefined;
  const saveOwnDetails = (onboarding: any, version: number) =>
    mutate("/account/onboarding", "PATCH", { onboarding, version });
  const notices = staff
    ? (workspace.employees as any[]).flatMap((emp) => {
        const out: { id: string; title: string; message: string; target: string }[] = [];
        const waiting = awaitingVerification(emp.onboarding);
        if (waiting.length) {
          const id = `${emp.id}:await:${waiting.join("")}`;
          if (!dismissed.includes(id))
            out.push({ id, title: "Awaiting verification", message: `${emp.name} submitted ${waiting.join(" and ")}.`, target: "employees" });
        }
        const v = emp.onboarding?.verification;
        if (v?.aadhaar === "Verified" && v?.pan === "Verified" && !dismissed.includes(emp.id))
          out.push({ id: emp.id, title: "Identity verification complete", message: `${emp.name}'s Aadhaar and PAN are both verified.`, target: "employees" });
        return out;
      })
    : [];
  function dismissNotice(id: string) {
    const next = [...dismissed, id];
    setDismissed(next);
    try {
      localStorage.setItem("hrstudio-dismissed-notices", JSON.stringify(next));
    } catch {}
  }
  const gated = !!ownEmployee && !ownEmployee.onboarding;
  const currentTab = gated
    ? "gate"
    : allowed.some((item) => item.id === tab)
      ? tab
      : (allowed[0]?.id ?? "dashboard");
  const {
    employees,
    leaves,
    attendance,
    documents,
    jobs,
    candidates,
    assets,
    appraisals,
    emailLogs,
    company,
  } = workspace;
  const currentLanguage = language || company.suite?.defaultLanguage || "en";
  const openClock = attendance.find(
    (log) => log.employeeId === user.employeeId && !log.checkOut,
  );
  const navigate = (id: string) => setTab(id === "idcards" ? "idcard" : id);
  return (
    <WorkspaceShell
      notices={notices}
      onNotice={() => navigate("employees")}
      onDismissNotice={dismissNotice}
      user={user}
      company={company}
      items={allowed}
      active={currentTab}
      language={currentLanguage}
      busy={busy}
      onNavigate={navigate}
    >
      {/* The banner sits above the page's cards but BELOW every menu, dropdown and popover (z-50 in components/ui): Issue #86. */}
      {error && (
        <div className="sticky top-2 z-30 space-y-1">
          <ErrorMessage message={error} />
          <button
            className="text-xs underline bg-white dark:bg-slate-900 p-1 rounded"
            onClick={() => setError("")}
          >
            Dismiss
          </button>
        </div>
      )}
      {!user.employeeId && currentTab === "dashboard" && (
        <p className="rounded-xl bg-indigo-50 dark:bg-indigo-950 p-4 text-sm">
          Add your employee record, then link it in{" "}
          <button
            className="underline font-semibold"
            onClick={() => (mode === "work" ? window.location.assign("/settings/hr") : setTab("settings"))}
          >
            Settings
          </button>{" "}
          to use attendance.
        </p>
      )}
      <Suspense
        fallback={
          <p role="status" className="section-loading">
            Opening this section…
          </p>
        }
      >
        <fieldset disabled={busy} className="min-w-0 space-y-5">
          {currentTab === "dashboard" && (
            <DashboardView
              employees={employees}
              attendance={attendance}
              timezone={company.timezone}
              availableSections={allowed.map((item) => item.id)}
              leaveRequests={leaves}
              jobOpenings={jobs}
              assets={assets}
              currentUserName={user.name}
              onNavigate={navigate}
              onQuickCheckIn={() =>
                void mutate("/attendance/clock", "POST", {
                  action: openClock ? "out" : "in",
                })
              }
              isCheckedIn={!!openClock}
              checkInTime={openClock?.checkIn || null}
              canClock={!!user.employeeId}
              staff={staff}
            />
          )}
          {gated && ownEmployee ? (
            <MyProfileView gate employee={ownEmployee} onSave={saveOwnDetails} />
          ) : null}
          {ownEmployee && ownEmployee.onboarding && currentTab === "profile" && (
            <MyProfileView
              employee={ownEmployee}
              onSave={saveOwnDetails}
              documents={documents}
              onUpload={(data) => mutate("/documents", "POST", data)}
            />
          )}
          {currentTab === "employees" && (
            <EmployeesView
              employees={employees}
              companyDepartments={company.departments}
              suiteSettings={company.suite}
              onAddEmployee={(data) => create("employees", data)}
              onUpdateEmployee={(data) => update("employees", data.id, data)}
              onDeleteEmployee={(id) => remove("employees", id)}
              documents={staff ? documents : []}
              onAddDocument={(data) => mutate("/documents", "POST", data)}
            />
          )}
          {currentTab === "leaves" && (
            <LeavesView
              employees={employees}
              leaveRequests={leaves}
              attendanceLogs={attendance}
              leaveTypes={company.leaveTypes}
              canApprove={staff}
              currentEmployeeId={user.employeeId}
              onApplyLeave={(data) => create("leaves", data)}
              onApproveLeave={(id) =>
                update("leaves", id, { status: "Approved" })
              }
              onRejectLeave={(id) =>
                update("leaves", id, { status: "Rejected" })
              }
            />
          )}
          {currentTab === "payroll" && (
            <SuiteView
              key="payroll"
              user={user}
              workspace={workspace}
              onRefresh={refresh}
              initialSection="payroll"
            />
          )}
          {SETUP_SECTIONS.includes(currentTab) && (
            <SuiteView
              key={currentTab}
              user={user}
              workspace={workspace}
              onRefresh={refresh}
              initialSection={currentTab}
              sections={isSetupSection}
            />
          )}
          {currentTab === "operations" && (
            <SuiteView
              key="operations"
              user={user}
              workspace={workspace}
              onRefresh={refresh}
              sections={isWorkSection}
            />
          )}
          {currentTab === "documents" && (
            <DocsView
              employees={employees}
              documents={documents}
              companyName={company.name}
              readOnly={!staff}
              onAddDocument={(data) => mutate("/documents", "POST", data)}
              onDeleteDocument={(id) => remove("documents", id)}
            />
          )}
          {currentTab === "idcard" && (
            <IDCardView
              employees={employees}
              companyName={company.name}
              onUpdateEmployeeAvatar={(empId, avatarUrl) =>
                update("employees", empId, { avatar: avatarUrl })
              }
            />
          )}
          {currentTab === "recruitment" && (
            <RecruitmentView
              jobOpenings={jobs}
              candidates={candidates}
              departments={company.departments}
              onAddJobOpening={(data) => create("jobs", data)}
              onAddCandidate={(data) => create("candidates", data)}
              onUpdateCandidateStage={(id, stage) =>
                update("candidates", id, { stage })
              }
              onEvaluateCandidateAI={(id) =>
                mutate("/ai/evaluate", "POST", { candidateId: id })
              }
            />
          )}
          {currentTab === ATTENDANCE_TAB && <ErpEmbed src={ATTENDANCE_SRC} title="Attendance admin" />}
          {currentTab === HUB_TAB && <ErpEmbed src={HUB_SRC} title="ERP modules" />}
          {currentTab === "performance" && (
            <PerformanceView
              appraisals={appraisals}
              employees={employees}
              currentUserName={user.name}
              onAddAppraisal={(data) => create("appraisals", data)}
              onApproveAppraisal={(id) =>
                update("appraisals", id, { status: "Approved" })
              }
            />
          )}
          {currentTab === "assets" && (
            <AssetsView
              assets={assets}
              employees={employees}
              onAddAsset={(data) => create("assets", data)}
              onUpdateAssetStatus={(id, status, assignedToId) =>
                update("assets", id, { status, assignedToId })
              }
              onDeleteAsset={(id) => remove("assets", id)}
            />
          )}
          {currentTab === "orgchart" && <OrgChartView employees={employees} />}
          {currentTab === "emailhub" && (
            <EmailHubView
              employees={employees}
              emailLogs={emailLogs}
              mailConfigured={workspace.mailConfigured}
              onSend={(data) => mutate("/email/send", "POST", data)}
            />
          )}
        </fieldset>
      </Suspense>
      {currentTab === "settings" && (
        <SettingsView
          company={company}
          user={user}
          employees={employees}
          onRefresh={refresh}
        />
      )}
    </WorkspaceShell>
  );
}
