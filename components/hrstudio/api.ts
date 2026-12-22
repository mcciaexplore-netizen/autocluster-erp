/* eslint-disable */
export class ApiError extends Error { constructor(public status: number, message: string) { super(message); } }
export async function api<T = any>(path: string, method = 'GET', body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api/hr${path}`, { method, credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-HRStudio-Request': '1' }, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch (error) {
    // The browser could not reach the server (offline, a switching network, a sleeping tab): its own message, "Failed to fetch", means nothing to staff (Issue #85).
    if (error instanceof TypeError) throw new ApiError(0, "Couldn't reach the server. Check your internet connection and try again.");
    throw error;
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new ApiError(response.status, data.error || 'The request failed. Please try again.');
  return data;
}
