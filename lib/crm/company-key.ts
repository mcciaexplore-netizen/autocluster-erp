/** "Demo Auto Components Pvt. Ltd." -> "demo auto components": the same company written two ways matches. */
export function companyKey(name: string | null | undefined): string {
  return (name ?? "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9 ]+/g, " ")
    .split(/\s+/)
    .filter((w) => w && !["pvt", "private", "ltd", "limited", "llp", "co", "company", "inc", "the", "india", "m", "s"].includes(w))
    .join(" ");
}
