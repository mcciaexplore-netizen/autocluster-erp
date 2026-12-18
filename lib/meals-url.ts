/** A meal app address: empty (not set) or a proper https address. Plain module, used by the action and its tests. */
export function checkMealsAddress(raw: string, what: string): { ok: true; value: string | null } | { ok: false; message: string } {
  const v = raw.trim();
  if (!v) return { ok: true, value: null };
  if (v.length > 500) return { ok: false, message: `The ${what} is too long.` };
  let u: URL;
  try {
    u = new URL(v);
  } catch {
    return { ok: false, message: `The ${what} isn't a web address. It should look like https://meals.example.com` };
  }
  if (u.protocol !== "https:") return { ok: false, message: `The ${what} must start with https://` };
  if (!u.hostname.includes(".") || u.username || u.password) return { ok: false, message: `The ${what} isn't a proper web address. It should look like https://meals.example.com` };
  return { ok: true, value: u.toString() };
}
