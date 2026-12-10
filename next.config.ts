import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  // The PDF renderer runs on the server only (Node.js runtime). Its fonts are bundled in lib/pdf/fonts.generated.ts.
  serverExternalPackages: ["@react-pdf/renderer", "pdfkit", "ffmpeg-static"],
  // Audio Translation (the original app's own libraries, server only): pdfkit reads its built-in font data from its
  // own folder and ffmpeg-static finds its program next to itself, so both stay ordinary Node packages (not bundled),
  // and Vercel is told to ship those files with the two functions that use them.
  outputFileTracingIncludes: {
    "/api/audio-translation/transcribe": ["./node_modules/ffmpeg-static/ffmpeg*"],
    "/api/audio-translation/pdf": ["./node_modules/pdfkit/js/data/**"],
  },
  partialPrefetching: true,
  // HR Studio: its Excel import reads this file at run time (a worker thread), and its database setup reads the schema file.
  outputFileTracingIncludes: { "/api/hr/[[...path]]": ["./lib/hrstudio/server/excel-worker.cjs", "./lib/hrstudio/database/schema.sql"] },
  // forbidden(): the friendly no-access page (app/(app)/forbidden.tsx) instead of an error.
  experimental: { authInterrupts: true },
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
