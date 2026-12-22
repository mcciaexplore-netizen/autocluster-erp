/**
 * ERPOne: HR Studio's own Recruitment tab is switched off.
 *
 * ACDRI's job applications stay in Job openings (Settings > Job openings and the Careers applications), and the ERP has no Recruitment
 * module in this version. Nothing is deleted: the screen (components/modules/RecruitmentView.tsx), its records and its server routes are
 * all still here. Set this to true to show the tab again (it also comes back in Company modules under Configuration).
 */
export const HR_STUDIO_RECRUITMENT_ON = false;
