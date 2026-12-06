// Axis 10, part B: runs, failures, time and cost per model and service, from the whole test log. Free.
//
//   npm run axis10:allruns
//
// Writes data/axis10/all-runs.csv. Steps run on this computer (ffmpeg, music) are left out: no provider.
// Cost per usable output is added once the ratings are back.

import { mkdir, writeFile } from "node:fs/promises";
import { csv, readLog } from "./lib/fal-run.mjs";

/** Failed or lost runs caused by my own scripts, from the notes in the log and the progress reports. */
const SCRIPT_FAULTS = {
  "A2-007": "runner stopped before the download (billed)",
  "A2-008": "runner stopped before the download (billed)",
  "A3-001": "script sent a setting the service refuses",
  "A3-002": "script sent a setting the service refuses",
  "A3-003": "script sent a setting the service refuses",
  "A6-003": "script sent the files in a form the service refuses",
  "A6-004": "script sent the files in a form the service refuses",
};

const log = await readLog("data/test-log.csv");
const rows = log.filter((r) => !["ffmpeg", "royalty-free track"].includes(r.model));
const groups = new Map();
for (const r of rows) {
  const endpoint = /billed_as=([^;]+)/.exec(r.prompt_and_settings)?.[1] ?? /endpoint=([^; (]+)/.exec(r.prompt_and_settings)?.[1] ?? (r.model === "fal:hailuo" ? "fal-ai/minimax/hailuo-02/standard/image-to-video" : r.model);
  if (!groups.has(endpoint)) groups.set(endpoint, []);
  groups.get(endpoint).push(r);
}
const median = (xs) => (xs.length ? (xs[Math.floor((xs.length - 1) / 2)] + xs[Math.ceil((xs.length - 1) / 2)]) / 2 : null);
const sum = (rs) => rs.reduce((n, r) => n + (Number(r.cost_usd) || 0), 0);

const table = [...groups.entries()]
  .sort(([a], [b]) => a.localeCompare(b))
  .map(([endpoint, rs]) => {
    const done = rs.filter((r) => r.status === "completed");
    const lost = rs.filter((r) => r.status !== "completed");
    const mine = lost.filter((r) => SCRIPT_FAULTS[r.id]).length;
    const provider = lost.length - mine;
    const t = median(done.map((r) => Number(r.time_s)).filter((x) => x > 0).sort((a, b) => a - b));
    return [endpoint, [...new Set(rs.map((r) => r.axis))].sort((a, b) => a - b).join(" "), rs.length, done.length, provider, mine, `${((100 * provider) / (rs.length - mine || 1)).toFixed(1)}%`, t === null ? "" : t.toFixed(1), sum(rs).toFixed(4), done.length ? (sum(rs) / done.length).toFixed(4) : "", rs.filter((r) => r.cost_usd === "").length];
  });
const head = ["endpoint_as_billed", "axes", "runs", "completed", "failed_by_provider", "failed_by_my_scripts", "provider_failure_rate", "median_seconds", "cost_usd", "cost_per_completed_usd", "rows_without_cost"];
await mkdir("data/axis10", { recursive: true });
await writeFile("data/axis10/all-runs.csv", [head, ...table].map((r) => r.map(csv).join(",")).join("\n") + "\n");
console.log([head, ...table].map((r) => r.join("\t")).join("\n"));
console.log(`\n${rows.length} provider runs; $${sum(rows).toFixed(2)} of $${sum(log).toFixed(2)} logged (early setup tests included).`);
