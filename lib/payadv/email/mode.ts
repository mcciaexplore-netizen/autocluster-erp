/**
 * Whether emails really leave: EMAIL_MODE=live (exactly, lower case) sends for real, ANYTHING else (unset
 * included) is preview, the default and what localhost uses. A platform setting shared by every organisation.
 * Kept in its own tiny file so a page can read it without loading the mail providers.
 */
export function isLiveMode(): boolean {
  return process.env.EMAIL_MODE === "live";
}
