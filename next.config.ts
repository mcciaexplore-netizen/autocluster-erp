import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  // Docker / AWS only (the Dockerfile sets NEXT_OUTPUT=standalone): a self-contained server in .next/standalone.
  // Vercel builds leave it unset, so they don't change.
  output: process.env.NEXT_OUTPUT === "standalone" ? "standalone" : undefined,
  // The PDF renderer runs on the server only (Node.js runtime). Its fonts are bundled in lib/pdf/fonts.generated.ts.
  serverExternalPackages: ["@react-pdf/renderer", "pdfkit", "ffmpeg-static"],
  // Audio Translation (the original app's own libraries, server only): pdfkit reads its built-in font data from its
  // own folder and ffmpeg-static finds its program next to itself, so both stay ordinary Node packages (not bundled),
  // and Vercel is told to ship those files with the two functions that use them.
  outputFileTracingIncludes: {
    "/api/audio-translation/transcribe": ["./node_modules/ffmpeg-static/ffmpeg*"],
    "/api/audio-translation/pdf": ["./node_modules/pdfkit/js/data/**"],
    // HR Studio: its Excel import reads this file at run time (a worker thread), and its database setup reads the schema file.
    "/api/hr/[[...path]]": ["./lib/hrstudio/server/excel-worker.cjs", "./lib/hrstudio/database/schema.sql"],
    // The same files under a plain pattern: the key above holds [ ] which the matcher reads as a character class.
    "/api/hr/**": ["./lib/hrstudio/server/excel-worker.cjs", "./lib/hrstudio/database/schema.sql", "./node_modules/exceljs/**"],
  },
  partialPrefetching: true,
  // Module set-up screens moved into Settings: old addresses (bookmarks, emailed links) still work.
  async redirects() {
    return [
      { source: "/payment-desk/admin", destination: "/settings/payment-desk", permanent: false },
      { source: "/payment-desk/admin/:path*", destination: "/settings/payment-desk/:path*", permanent: false },
      { source: "/approvals/admin", destination: "/settings/approvals", permanent: false },
      { source: "/approvals/admin/:path*", destination: "/settings/approvals/:path*", permanent: false },
      // Pages that only sent people on (a page that only redirects can't be checked for instant navigation).
      { source: "/payment-desk/new", destination: "/payment-desk", permanent: false },
      { source: "/settings/approvals/historical-import", destination: "/settings/approvals/import", permanent: false },
    ];
  },
  // forbidden(): the friendly no-access page (app/(app)/forbidden.tsx) instead of an error.
  experimental: { authInterrupts: true },
  // Attendance asks the phone for its location at check-in, so geolocation is allowed for its own pages only (nothing else is changed).
  async headers() {
    return [{ source: "/attendance/:path*", headers: [{ key: "Permissions-Policy", value: "geolocation=(self)" }] }];
  },
  turbopack: {
    root: path.resolve(__dirname),
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
