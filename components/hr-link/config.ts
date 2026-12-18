/**
 * The ONE switch for HR Studio's own, native Recruitment screen (its jobs and candidates). Everything else here is unaffected.
 *
 *   true  (now):  the native screen is hidden. HR Studio's Recruitment tab shows the ERP1 Recruitment module, so people see one recruitment
 *                 system, not two. The native code and its data (the jobs and candidates HR Studio already holds) are untouched.
 *   false:        the native Recruitment tab is back exactly as the original, and the ERP1 module has a tab of its own beside it, named
 *                 "Recruitment module".
 *
 * Change it here and rebuild; nothing is stored. See HR-LINK-INTEGRATION.md.
 */
export const HIDE_NATIVE_RECRUITMENT = true;
