/**
 * The product mark on HR Studio's own sign-in screens. ERP1 build: no third-party logo is shipped here; the company's initials
 * (or a plain "HR") sit in a neutral badge, so nothing but the company's own name can appear. The product name stays "HR Studio".
 */
const SKIP = new Set(["and", "of", "the", "&", "co", "co.", "pvt", "pvt.", "ltd", "ltd.", "limited", "private", "llp", "inc", "inc."]);

function initials(name?: string) {
  const words = (name ?? "")
    .replace(/\([^)]*\)/g, " ")
    .split(/[\s,]+/)
    .filter((w) => w && !SKIP.has(w.toLowerCase()) && /^[A-Za-z]/.test(w));
  return words.slice(0, 2).map((w) => w[0].toUpperCase()).join("") || "HR";
}

export function BrandMark({ companyName }: { companyName?: string }) {
  return (
    <div className="brand-mark">
      <div className="brand-logo" aria-hidden="true">
        <span
          style={{
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            width: 40,
            height: 40,
            borderRadius: 8,
            background: "var(--ink, #1f2937)",
            color: "#fff",
            fontWeight: 700,
            fontSize: 16,
            letterSpacing: "0.02em",
          }}
        >
          {initials(companyName)}
        </span>
      </div>
      <span className="brand-product">
        HR Studio<span>People & workplace</span>
      </span>
    </div>
  );
}
