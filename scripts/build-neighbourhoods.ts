/** Compile the city's 158 neighbourhood boundaries. Run: npm run build:neighbourhoods */
import { writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { simplifyIdx, type LonLat } from "../lib/geo";

const URL_ = "https://ckan0.cf.opendata.inter.prod-toronto.ca/dataset/fc443770-ef0a-4025-9c2c-2cb558bfab00/resource/0719053b-28b7-48ea-b863-068823a93aaa/download/neighbourhoods-4326.geojson";
const r5 = (n: number) => Math.round(n * 1e5) / 1e5;
type Ring = LonLat[];

async function main() {
  const raw = await (await fetch(URL_)).json();
  const out = raw.features.map((f: { properties: { AREA_NAME: string }; geometry: { type: string; coordinates: Ring[] | Ring[][] } }) => {
    const polys = (f.geometry.type === "MultiPolygon" ? f.geometry.coordinates : [f.geometry.coordinates]) as Ring[][];
    const rings = polys.map((p) => simplifyIdx(p[0], 12).map((i) => [r5(p[0][i][0]), r5(p[0][i][1])] as LonLat)).filter((r) => r.length > 3).sort((a, b) => b.length - a.length);
    return [f.properties.AREA_NAME.replace(/\s*\(\d+\)$/, ""), rings];
  });
  const buf = gzipSync(JSON.stringify(out), { level: 9 });
  writeFileSync("data/toronto/neighbourhoods.json.gz", buf);
  console.log({ neighbourhoods: out.length, kb: Math.round(buf.length / 1024) });
}
main().catch((e) => { console.error(e); process.exit(1); });
