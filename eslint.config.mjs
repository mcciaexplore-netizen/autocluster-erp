import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
  // Auto Cluster Media's screens are the original app's code (plain <img> thumbnails, as in the original).
  { files: ["components/autocluster-media/**"], rules: { "@next/next/no-img-element": "off" } },
]);

export default eslintConfig;
