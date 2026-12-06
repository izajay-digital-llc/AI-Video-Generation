// Axis 9 merchant test: costs and figures from the log. The ads themselves are made in the app (AXIS9_STUDY=1).
//
//   npm run axis9 -- --report [--batch 202612100900]
//   npm run axis9 -- --fill-costs            after the session, from fal's billing
//
// Don't run --fill-costs while merchants are working: it rewrites the log.

import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { FAL_VIDEO_MODELS } from "../src/lib/providers/fal-models.ts";
import { parseArgs, readLog } from "./lib/fal-run.mjs";
import { fillCosts } from "./lib/steps.mjs";

const args = parseArgs(process.argv.slice(2));
const LOG = "data/test-log.csv";
const PENDING = "data/axis9/pending";
const pending = existsSync(PENDING) ? await Promise.all((await readdir(PENDING)).map(async (f) => JSON.parse(await readFile(`${PENDING}/${f}`, "utf8")))) : [];

if (args["fill-costs"]) await fillCosts(LOG, 9, { billedAs: { [FAL_VIDEO_MODELS.seedance.image]: "fal-ai/bytedance/seedance/v1/pro/fast/image-to-video" } });

const rows = (await readLog(LOG)).filter((r) => r.id.startsWith("A9-") && (!args.batch || r.prompt_and_settings.endsWith(`batch=${args.batch}`)));
const code = (r) => /participant=(\w+)/.exec(r.prompt_and_settings)?.[1] ?? "?";
console.log("code  clips ok/failed  ads ok/failed  first generation (UTC)  first ad ready after  cost");
for (const c of [...new Set(rows.map(code))].sort()) {
  const mine = rows.filter((r) => code(r) === c);
  const of = (re, status) => mine.filter((r) => re.test(r.approach) && r.status === status).length;
  const start = mine.map((r) => r.datetime_utc).sort()[0];
  const ads = mine.filter((r) => r.approach === "merchant-ad-assembly" && r.status === "completed");
  // The assembly row is written when the ad is ready.
  const first = ads.length ? `${((Date.parse(ads[0].datetime_utc) - Date.parse(start)) / 60_000).toFixed(1)} min` : "no ad";
  const blank = mine.filter((r) => r.cost_usd === "" && r.status === "completed").length;
  console.log(`${c.padEnd(6)}${`${of(/image-to-video/, "completed")}/${of(/image-to-video/, "failed")}`.padEnd(17)}${`${ads.length}/${of(/assembly|tts-failed/, "failed")}`.padEnd(15)}${start.slice(0, 19).padEnd(24)}${first.padEnd(22)}$${mine.reduce((n, r) => n + (Number(r.cost_usd) || 0), 0).toFixed(3)}${blank ? ` (${blank} not yet billed)` : ""}`);
}
if (!rows.length) console.log("(nothing logged yet)");
if (pending.length) console.log(`\n${pending.length} clip(s) submitted but not logged yet (the page was closed before they finished?): ${pending.map((p) => `${p.code} ${p.videoId}`).join(", ")}\nOpen the Library page signed in as that account to collect them.`);
console.log("\n'Would you publish this ad?' comes from the questionnaire and the recording, not from this log.");
