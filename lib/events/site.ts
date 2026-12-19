/**
 * The Auto Cluster website's frame (header menu, footer) that the public Events pages are wrapped in, so the ERP's
 * /website/events looks like a page of https://autoclusterpune.org. The menu and footer links point at that website's own
 * pages. The address can be changed with the WEBSITE_BASE_URL setting; everything else is plain text here.
 */
export const SITE = {
  /** The main website, no trailing slash. */
  base: (process.env.WEBSITE_BASE_URL ?? "https://autoclusterpune.org").replace(/\/+$/, ""),
  /** The logo used when Settings > Organisation has none. */
  logo: "https://autoclusterpune.org/logos/logo-new-w.png",
  nav: [
    { label: "Services", path: "/services" },
    { label: "Hall Booking", path: "/hall-booking" },
    { label: "Events", path: "/events", here: true },
    { label: "Careers", path: "/careers" },
    { label: "About", path: "/about" },
    { label: "Contact", path: "/contact" },
  ],
  enquire: "/contact",
  legal: [
    { label: "Data Policy", path: "/legal/privacy-policy" },
    { label: "Terms And Conditions", path: "/legal/terms" },
    { label: "Accessibility", path: "/legal/accessibility" },
  ],
  social: [
    { label: "LinkedIn", href: "https://www.linkedin.com/company/auto-cluster-development-research-institute/" },
    { label: "Instagram", href: "https://www.instagram.com/autocluster_pune/" },
    { label: "Facebook", href: "https://www.facebook.com/acdrinews/" },
  ],
  /** The colours of the website, so the cards and filters match it. */
  color: { teal: "#00567A", indigo: "#393185", cyan: "#00A0E3", tint: "#F1F8FC" },
} as const;
