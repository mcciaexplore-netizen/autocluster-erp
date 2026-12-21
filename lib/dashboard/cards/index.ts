/**
 * Every module's dashboard cards, in the order they appear. A module that has cards adds one line here (and its own file in this folder);
 * a module that does not exist yet (Admin, Skill, Incubation, Documents and NABL) simply has no line and shows nothing.
 */
import type { DashboardCard } from "../types";
import { approvalsCard } from "./approvals";
import { crmCard } from "./crm";
import { inventoryCard } from "./inventory";
import { invoicingCard } from "./invoicing";
import { labCard } from "./lab";
import { maintenanceCard } from "./maintenance";
import { projectsCard } from "./projects";
import { purchaseCard } from "./purchase";
import { quotationsCard } from "./quotations";
import { revenueCard } from "./revenue";
import { spendCard } from "./spend";

export const ALL_CARDS: DashboardCard[] = [approvalsCard, crmCard, quotationsCard, projectsCard, labCard, invoicingCard, revenueCard, purchaseCard, spendCard, inventoryCard, maintenanceCard];
