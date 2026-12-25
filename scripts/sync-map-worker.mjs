import { copyFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
const dist = path.dirname(createRequire(import.meta.url).resolve("maplibre-gl/dist/maplibre-gl.css"));
copyFileSync(path.join(dist, "maplibre-gl-worker.mjs"), "public/maplibre-gl-worker.mjs");
