import type { OrgSettings } from "../org-settings";

const MB = 1024 * 1024;

/** The organisation's upload limits in bytes: one file (maxFileMb) and all documents of one refund together (refundTotalMb). */
export function fileLimitsFrom(settings: Pick<OrgSettings, "maxFileMb" | "refundTotalMb">): { maxFileBytes: number; refundTotalBytes: number } {
  return { maxFileBytes: settings.maxFileMb * MB, refundTotalBytes: settings.refundTotalMb * MB };
}
