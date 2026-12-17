import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  // The PDF renderer runs on the server only (Node.js runtime). Its fonts are bundled in lib/pdf/fonts.generated.ts.
  serverExternalPackages: ["@react-pdf/renderer"],
  partialPrefetching: true,
  // HR Studio: its Excel import reads this file at run time (a worker thread), and its database setup reads the schema file.
  outputFileTracingIncludes: { "/api/hr/[[...path]]": ["./lib/hrstudio/server/excel-worker.cjs", "./lib/hrstudio/database/schema.sql"] },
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
