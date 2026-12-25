import type { NextConfig } from "next";
import { withWorkflow } from "workflow/next";

const nextConfig: NextConfig = {
  // Ship native/WASM packages and the compiled network files as they are.
  serverExternalPackages: ["@electric-sql/pglite", "@electric-sql/pglite-postgis", "postgres", "web-push", "gtfs-realtime-bindings"],
  outputFileTracingIncludes: { "/**": ["./data/**/*.gz"] },
  // The file name never changes, so the page asks for it by version.
  headers: async () => [{ source: "/maplibre-gl-worker.mjs", has: [{ type: "query", key: "v" }], headers: [{ key: "cache-control", value: "public, max-age=31536000, immutable" }] }],
  // Its badge sat on top of the panels. Errors still appear.
  devIndicators: false,
  turbopack: { rules: { "*.css": { loaders: ["@tailwindcss/turbopack"], as: "*.css" } } },
};
export default withWorkflow(nextConfig);
