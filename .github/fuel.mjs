// Saves EIA's weekly average pump prices (public domain) to fuel.json.gz, for Waybite to read like its other data.
// Run by .github/workflows/fuel.yml with the key in the EIA_API_KEY secret. Self-check, no network: node .github/fuel.mjs --check
import { writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";

// EIA area codes, named the way the app looks them up (js/app.js: PADD and STATE_NAMES).
const AREAS = {
  NUS: "U.S.", R1X: "New England", R1Y: "Central Atlantic", R1Z: "Lower Atlantic", R20: "Midwest", R30: "Gulf Coast",
  R40: "Rocky Mountain", R50: "West Coast", R5XCA: "West Coast less California", SCA: "California", SCO: "Colorado",
  SFL: "Florida", SMA: "Massachusetts", SMN: "Minnesota", SNY: "New York", SOH: "Ohio", STX: "Texas", SWA: "Washington",
};
const PRODUCTS = { EPMR: "gas", EPD2D: "diesel" }; // regular gasoline, on-highway diesel

function shape(rows) {
  const latest = rows.reduce((max, r) => (r.period > max ? r.period : max), "");
  const out = { week: latest.replace(/^\d\d(\d\d)-(\d\d)-(\d\d)$/, "$2/$3/$1"), gas: {}, diesel: {} };
  for (const r of rows) {
    const kind = PRODUCTS[r.product], area = AREAS[r.duoarea];
    if (r.period === latest && kind && area && r.value != null) out[kind][area] = +r.value;
  }
  return out;
}

if (process.argv.includes("--check")) {
  const d = shape([
    { period: "2026-12-14", product: "EPMR", duoarea: "NUS", value: "3.10" },
    { period: "2026-12-07", product: "EPMR", duoarea: "NUS", value: "3.40" },
    { period: "2026-12-14", product: "EPD2D", duoarea: "R30", value: "4.90" },
    { period: "2026-12-14", product: "EPMR", duoarea: "Y05LA", value: "9.99" },
  ]);
  if (!(d.week === "12/14/26" && d.gas["U.S."] === 3.1 && d.diesel["Gulf Coast"] === 4.9 && Object.keys(d.gas).length === 1))
    throw new Error(`self-check failed: ${JSON.stringify(d)}`);
  console.log("ok");
} else {
  const key = process.env.EIA_API_KEY;
  if (!key) throw new Error("EIA_API_KEY is not set");
  const q = new URLSearchParams({ api_key: key, frequency: "weekly", "data[0]": "value",
    "sort[0][column]": "period", "sort[0][direction]": "desc", length: "300" });
  for (const p of Object.keys(PRODUCTS)) q.append("facets[product][]", p);
  for (const a of Object.keys(AREAS)) q.append("facets[duoarea][]", a);
  const res = await fetch(`https://api.eia.gov/v2/petroleum/pri/gnd/data/?${q}`, { signal: AbortSignal.timeout(30000) });
  // EIA's own reason, with the key scrubbed in case it is echoed back into the public job log.
  if (!res.ok) throw new Error(`EIA ${res.status} ${(await res.text()).slice(0, 300).replaceAll(key, "[key]")}`);
  const data = shape((await res.json()).response?.data ?? []);
  // Refuse to overwrite good prices with a broken file.
  if (!data.gas["U.S."] || !data.diesel["U.S."]) throw new Error(`EIA data changed shape: ${JSON.stringify(data).slice(0, 300)}`);
  writeFileSync("fuel.json.gz", gzipSync(JSON.stringify(data)));
  console.log(`week of ${data.week}: ${Object.keys(data.gas).length} gas and ${Object.keys(data.diesel).length} diesel areas`);
}
