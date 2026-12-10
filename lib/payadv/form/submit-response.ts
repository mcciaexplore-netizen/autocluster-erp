/** What the form shows when the submission was refused, and the safe way to read the answer (ported from the original). */
export const ATTACHMENT_SIZE_ERROR = "Your attachments are too large to submit - please compress them or contact Accounts for help.";

/**
 * The server answers JSON. A platform failure (too large, gateway) answers HTML or nothing, so the body is read as
 * text and parsed only when it is JSON; a 413 is reported as a size problem rather than a parse error.
 */
export async function readSubmitResponse(response: Response) {
  const text = await response.text();
  let data: Record<string, string | null> = {};
  try {
    data = text ? (JSON.parse(text) as Record<string, string | null>) : {};
  } catch {
    // Not JSON: the caller still gets a status-aware message instead of a parse exception.
  }
  return { data, sizeError: response.status === 413 };
}
