/**
 * Emails about a new job application: an acknowledgement to the applicant, and a notice to everyone with the HR role
 * (until someone has it, to the Admins). The notice carries no personal details, only the number, the role and a link:
 * the application itself is only shown in the ERP to careers.applications (HR and Admin).
 * Each email is sent once (email_log dedupe keys). Plain Node: the route, scripts and tests use it.
 */
import { and, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import type { DB } from "../../db/client";
import { appUsers, jobApplications, roles, settings, userRoles } from "../../db/schema";
import { sendLogged } from "../email";
import { appBaseUrl } from "../crm/website-notify";

/** The people told about new applications: active sign-ins with the HR role, else with the Admin role. */
export async function applicationRecipients(db: DB): Promise<{ role: "HR" | "Admin"; emails: string[] }> {
  const holders = async (role: string) =>
    (
      await db
        .select({ email: appUsers.email })
        .from(appUsers)
        .innerJoin(userRoles, eq(userRoles.userId, appUsers.id))
        .innerJoin(roles, eq(roles.id, userRoles.roleId))
        .where(and(inArray(roles.name, [role]), isNull(appUsers.deactivatedAt), eq(appUsers.canSignIn, true), eq(appUsers.isDemo, false), isNotNull(appUsers.email)))
    )
      .map((r) => r.email!.trim().toLowerCase())
      .filter((e) => e.includes("@"));
  const hr = [...new Set(await holders("HR"))];
  if (hr.length) return { role: "HR", emails: hr };
  return { role: "Admin", emails: [...new Set(await holders("Admin"))] };
}

export async function notifyNewJobApplication(db: DB, applicationId: string): Promise<void> {
  const [a] = await db.select().from(jobApplications).where(eq(jobApplications.id, applicationId));
  if (!a) return;
  const [s] = await db.select({ orgName: settings.orgName, orgEmail: settings.orgEmail }).from(settings).where(eq(settings.id, 1));
  const org = s?.orgName || "Auto Cluster";
  const role = a.position || "a role";
  if (a.email) {
    await sendLogged(db, {
      kind: "careers-ack",
      to: a.email,
      subject: `We received your application (${a.applicationNo})`,
      text: [
        `Dear ${a.name},`,
        ``,
        `Thank you for applying for ${role} at ${org}. Your reference number is ${a.applicationNo}.`,
        `Our HR team reviews every application and will contact you if there is a fit.`,
        ``,
        `${org}`,
      ].join("\n"),
      replyTo: s?.orgEmail || null,
      dedupeKey: `careers-ack:${a.id}`,
    });
  }
  const { emails } = await applicationRecipients(db);
  const link = `${appBaseUrl()}/hr/recruitment`;
  for (const to of emails) {
    await sendLogged(db, {
      kind: "careers-hr",
      to,
      subject: `New job application ${a.applicationNo}: ${role}`.slice(0, 300),
      text: [`A new job application came in from the website's Careers page. It is under "Applied" in HR > Recruitment.`, ``, `Reference: ${a.applicationNo}`, `Role: ${role}`, ``, `Open it in the ERP: ${link}`].join("\n"),
      dedupeKey: `careers-hr:${a.id}:${to}`,
    });
  }
}
