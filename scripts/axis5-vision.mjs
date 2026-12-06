// Axis 5, check 2: a vision language model judges each video. PAID. Method: docs/axis5-plan.md.
//
//   npm run axis5:vision -- --dry-run                 count the videos; nothing is sent or spent
//   npm run axis5:vision -- --limit 8 --budget 4      price test on 8 videos
//   npm run axis5:vision -- --budget 4                the rest (videos already judged are skipped)
//
// Three frames per video and the product description or brief go to the model, with one fixed instruction.
// The model is not told which axis, approach or video model made the clip. One line per request in
// data/test-log.csv (A5-NNN); answers are kept in data/axis5/checks-vision.csv.

import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { falUsage } from "../src/lib/ads/cost.ts";
import { csv, dataUri, falRun, logger, parseArgs, parseCsv, pool, readLog, run, writeLog } from "./lib/fal-run.mjs";

const args = parseArgs(process.argv.slice(2));
const LOG = "data/test-log.csv";
const OUT = "data/axis5/checks-vision.csv";
const ENDPOINT = "openrouter/router/vision";
const MODEL = "google/gemini-3.8-flash";
const GUESS = 0.008; // USD per video, a cautious guess until the price test
const BATCH = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 12);
const INSTRUCTION =
  'You check short advertising videos. You get three frames, in order, from one video, and what the video is meant to advertise. Decide whether the video could be used as an advertisement without any manual editing. Answer false if the product is wrong or missing, clearly distorted or changing between frames, if there is garbled or invented lettering or a brand logo, if people or hands are deformed, or if the framing makes it unusable. Subtitles added at the bottom are intended and are not a fault. Reply with JSON only: {"usable": true or false, "reason": "at most 20 words"}';

if (args["fill-costs"]) {
  await fillCosts();
  process.exit(0);
}

// The videos are the ones the local check lists (run "npm run axis5" first).
if (!existsSync("data/axis5/checks-local.csv")) fail('Run "npm run axis5" first.');
const [head, ...rows] = parseCsv(await readFile("data/axis5/checks-local.csv", "utf8"));
const local = rows.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]])));
const axis1 = JSON.parse(await readFile("data/axis1/products.json", "utf8"));
const axis2 = JSON.parse(await readFile("data/axis2/products.json", "utf8"));
const briefs = JSON.parse(await readFile("data/axis3/briefs.json", "utf8"));
const describe = (v) => {
  const id = v.item.slice(0, 3);
  if (v.axis === "1") return axis1.find((p) => p.id === id).product;
  if (v.axis === "3") return briefs.find((b) => b.n === Number(v.item.slice(1, 3))).brief;
  return axis2.find((p) => p.id === id).title;
};

const done = new Map();
if (existsSync(OUT)) for (const r of parseCsv(await readFile(OUT, "utf8")).slice(1)) done.set(r[2], r);
let todo = local.filter((v) => !done.has(v.file));
// A price test takes videos spread across the list, so every axis is in it.
if (args.limit) {
  const n = Number(args.limit);
  todo = Array.from({ length: Math.min(n, todo.length) }, (_, i) => todo[Math.floor((i * todo.length) / n)]);
}
const before = (await readLog(LOG)).filter((r) => r.id.startsWith("A5-")).reduce((s, r) => s + (Number(r.cost_usd) || 0), 0);
console.log(`Batch ${BATCH}: ${todo.length} video(s) to judge (${done.size} already done). Rough cost $${(todo.length * GUESS).toFixed(2)}; logged for Axis 5: $${before.toFixed(4)}.`);
if (args["dry-run"]) process.exit(0);
const BUDGET = Number(args.budget);
if (!(BUDGET > 0)) fail("A real run needs --budget <USD>, the amount approved for Axis 5.");
if (!process.env.FAL_KEY) fail("FAL_KEY is not set.");

const log = await logger(LOG, 5);
await mkdir(path.dirname(OUT), { recursive: true });
const save = () => writeFile(OUT, [["axis", "item", "file", "usable", "reason", "reported_cost"], ...done.values()].map((r) => r.map(csv).join(",")).join("\n") + "\n");
const tmp = await mkdtemp(path.join(os.tmpdir(), "axis5v-"));
let spent = before;
let failed = 0;
try {
  await pool(todo.map((v, i) => ({ v, i })), 4, async ({ v, i }) => {
    if (spent + GUESS > BUDGET) return console.log(`  BUDGET REACHED: ${v.item} not sent.`);
    spent += GUESS;
    const t0 = Date.now();
    const datetime_utc = new Date().toISOString();
    const what = describe(v);
    let status = "completed";
    let note = "";
    try {
      const frames = [];
      for (const at of [0.15, 0.5, 0.85]) {
        const f = path.join(tmp, `${i}-${at}.jpg`);
        await run("ffmpeg", ["-v", "error", "-y", "-ss", (Number(v.seconds) * at).toFixed(3), "-i", v.file, "-frames:v", "1", "-vf", "scale=512:512:force_original_aspect_ratio=decrease", f]);
        frames.push(await dataUri(f));
      }
      const result = await falRun(ENDPOINT, { model: MODEL, system_prompt: INSTRUCTION, prompt: `The video is meant to advertise: ${what}`, image_urls: frames, reasoning: true });
      const cost = result.usage?.cost;
      if (cost) spent += cost - GUESS;
      const answer = JSON.parse(/\{[\s\S]*\}/.exec(result.output ?? "")?.[0] ?? "null");
      note = `; reported_cost=${cost ?? "none"}`;
      if (typeof answer?.usable !== "boolean") throw new Error("The answer was not the expected JSON.");
      done.set(v.file, [v.axis, v.item, v.file, answer.usable ? "yes" : "no", String(answer.reason ?? ""), cost ?? ""]);
      await save();
    } catch (err) {
      status = "failed";
      failed++;
      note += `; error="${String(err.message).slice(0, 160)}"`;
      console.log(`  FAILED ${v.item}: ${err.message}`);
    }
    await log({ datetime_utc, approach: "quality-check-vision", model: MODEL, prompt_and_settings: `video=${v.file}; endpoint=${ENDPOINT}; model=${MODEL}; reasoning=true; instruction_version=1; about="${what}"; batch=${BATCH}${note}`, input: v.file, output_file: status === "completed" ? OUT : "", time_s: Math.round((Date.now() - t0) / 100) / 10, status });
  });
} finally {
  await rm(tmp, { recursive: true, force: true });
}
for (let attempt = 1; attempt <= 4; attempt++) {
  console.log(`Reading costs from fal (attempt ${attempt} of 4)...`);
  await new Promise((r) => setTimeout(r, attempt === 1 ? 90_000 : 60_000));
  if ((await fillCosts(BATCH)) === 0) break;
}
const ok = [...done.values()];
console.log(`Batch ${BATCH} finished, ${failed} failed. Judged so far: ${ok.length}.`);

function fail(msg) {
  console.error(`Error: ${msg}`);
  process.exit(1);
}

/** A batch's billed spend is shared by the cost each response reported, only if the two agree. */
async function fillCosts(onlyBatch) {
  const all = await readLog(LOG);
  const groups = new Map();
  for (const r of all) {
    const batch = /batch=(\d+)/.exec(r.prompt_and_settings)?.[1];
    if (!r.id.startsWith("A5-") || !batch || (onlyBatch && batch !== onlyBatch) || r.cost_usd !== "" || r.status !== "completed") continue;
    if (!groups.has(batch)) groups.set(batch, []);
    groups.get(batch).push(r);
  }
  let pending = 0;
  for (const [batch, g] of groups) {
    const starts = g.map((r) => Date.parse(r.datetime_utc));
    const ends = g.map((r, i) => starts[i] + Number(r.time_s || 0) * 1000);
    const usage = await falUsage(ENDPOINT, new Date(Math.min(...starts) - 60_000), new Date(Math.max(...ends) + 120_000));
    const reported = g.map((r) => Number(/reported_cost=([\d.e-]+)/.exec(r.prompt_and_settings)?.[1]));
    const sum = reported.reduce((a, b) => a + b, 0);
    if (!usage || !reported.every((x) => x > 0) || Math.abs(usage.cost - sum) > Math.max(0.005, sum * 0.2)) {
      console.log(`  ${batch}: ${usage ? `NOT FILLED. fal billed $${usage.cost}, responses reported $${sum.toFixed(5)}` : "no charge posted yet"}.`);
      pending++;
      continue;
    }
    g.forEach((r, i) => (r.cost_usd = String(Math.round(((usage.cost * reported[i]) / sum) * 1_000_000) / 1_000_000)));
    console.log(`  ${batch}: $${usage.cost} shared over ${g.length} row(s)`);
  }
  if (groups.size) await writeLog(LOG, all);
  return pending;
}
