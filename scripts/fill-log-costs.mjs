// Fills empty cost_usd cells in data/test-log.csv for fal video clips, from fal's usage API.
// Use it if a cost was blank because fal hadn't posted the charge yet.
//   node --env-file=.env.local scripts/fill-log-costs.mjs
import { readFileSync, writeFileSync } from "node:fs";

const MODELS = {
  "fal:hailuo": "fal-ai/minimax/hailuo-02/standard/image-to-video",
  "fal:seedance": "fal-ai/bytedance/seedance/v1/lite/image-to-video",
  "fal:wan": "fal-ai/wan/v2.2-a14b/image-to-video",
};
const file = "data/test-log.csv";
const rows = parseCsv(readFileSync(file, "utf8"));
const COL = Object.fromEntries(rows[0].map((h, i) => [h, i]));

// Group the blank clip rows of one ad (same id prefix) and split that ad's spend evenly.
const groups = new Map();
for (const r of rows.slice(1)) {
  const endpoint = MODELS[r[COL.model]];
  if (!endpoint || r[COL.cost_usd] !== "" || !r[COL.id].includes("-clip")) continue;
  const ad = r[COL.id].split("-clip")[0];
  if (!groups.has(ad)) groups.set(ad, { endpoint, rows: [] });
  groups.get(ad).rows.push(r);
}

for (const [ad, g] of groups) {
  const start = Math.min(...g.rows.map((r) => Date.parse(r[COL.datetime_utc]))) - 60_000;
  const lastEnd = Math.max(
    ...g.rows.map((r) => Date.parse(r[COL.datetime_utc]) + Number(r[COL.time_s] || 0) * 1000),
  );
  const qs = new URLSearchParams({
    endpoint_id: g.endpoint,
    start: new Date(start).toISOString(),
    end: new Date(lastEnd + 120_000).toISOString(),
    expand: "summary",
  });
  const res = await fetch(`https://api.fal.ai/v1/models/usage?${qs}`, {
    headers: { Authorization: `Key ${process.env.FAL_KEY}` },
  });
  const sum = res.ok ? ((await res.json()).summary ?? []).reduce((a, s) => a + (s.cost ?? 0), 0) : null;
  if (!sum) {
    console.log(`${ad}: no charge posted yet`);
    continue;
  }
  for (const r of g.rows) r[COL.cost_usd] = String(Math.round((sum / g.rows.length) * 10000) / 10000);
  console.log(`${ad}: $${sum} split over ${g.rows.length} clip(s)`);
}

writeFileSync(file, rows.map((r) => r.map((c) => `"${c.replace(/"/g, '""')}"`).join(",")).join("\n") + "\n");

function parseCsv(text) {
  const out = [];
  let row = [];
  let cell = "";
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "\r" && !q) continue;
    if (q) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else q = false;
      } else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") {
      row.push(cell);
      cell = "";
    } else if (c === "\n") {
      row.push(cell);
      out.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  if (cell || row.length) {
    row.push(cell);
    out.push(row);
  }
  return out;
}
