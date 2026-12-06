// Axis 3 runner: prompt assistant. 30 short briefs, each generated raw and after automatic rewriting.
// Plan: docs/axis3-plan.md. Briefs: data/axis3/briefs.json. Instruction: data/axis3/rewrite-instruction.txt.
//
// Run:  npm run axis3 -- --help
//
// Every rewrite and every clip is one line in data/test-log.csv (ID A3-NNN), written when it happens.
// Outputs stay in data/axis3/out/ (out-mock/ for --mock). Re-running skips what already exists, so a
// rewritten prompt is never replaced and no clip is paid twice. Nothing is edited by hand.

import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { falUsage } from "../src/lib/ads/cost.ts";
import { FAL_VIDEO_MODELS } from "../src/lib/providers/fal-models.ts";
import { download, falRun, logger, parseArgs, pool, readLog, run, writeLog } from "./lib/fal-run.mjs";

const HELP = `
Usage: npm run axis3 -- [options]

  --only 1,2,3        only these brief numbers (default: all 30)
  --budget 15         required for a real run: Axis 3 spend in USD that must not be passed
  --concurrency 6     jobs at the same time (default 6)
  --dry-run           print the plan and expected cost; nothing is generated or spent
  --mock              run with fake rewrites and clips; spends nothing
  --fill-costs        fill blank cost cells from fal's usage API, then stop

Test run from the plan:  npm run axis3 -- --only 1,2,3 --budget 15
`;

const args = parseArgs(process.argv.slice(2));
if (args.help) {
  console.log(HELP);
  process.exit(0);
}

const ROOT = process.cwd();
const MOCK = !!args.mock;
const LOG = path.join(ROOT, "data", MOCK ? "test-log.mock.csv" : "test-log.csv");
const OUT = path.join(ROOT, "data", "axis3", MOCK ? "out-mock" : "out");
const BATCH = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 12);

const REWRITE_ENDPOINT = "openrouter/router";
const REWRITE_MODEL = "google/gemini-3.8-flash";
/** Expected USD per generation. Video prices are those billed in Axis 1; the rewrite is a cautious guess. */
const PRICE = { hailuo: 0.27, seedance: 0.063, wan: 0.245, rewrite: 0.01 };
const WAN_FRAMES = 49; // 3 s at 16 fps
const BILLED_AS = { "fal-ai/bytedance/seedance/v1/lite/text-to-video": "fal-ai/bytedance/seedance/v1/pro/fast/text-to-video" };

/** The same request for both versions of a brief: only the prompt text differs. */
function clipBody(model, prompt) {
  const body = FAL_VIDEO_MODELS[model].payload({ prompt, aspectRatio: "9:16" });
  if (model === "seedance") body.duration = "3";
  if (model === "wan") body.num_frames = WAN_FRAMES;
  return body;
}

if (args["fill-costs"]) {
  await fillCosts();
  process.exit(0);
}

// ---------- plan ----------
const instruction = (await readFile("data/axis3/rewrite-instruction.txt", "utf8")).trim();
const all = JSON.parse(await readFile("data/axis3/briefs.json", "utf8"));
const only = args.only === undefined ? null : String(args.only).split(",").map(Number);
const briefs = all.filter((b) => !only || only.includes(b.n));
if (briefs.length === 0 || (only && briefs.length !== only.length)) fail(`--only must list brief numbers between 1 and ${all.length}.`);
for (const b of briefs) {
  b.dir = path.join(OUT, `B${String(b.n).padStart(2, "0")}`);
  b.promptFile = path.join(b.dir, "improved-prompt.txt");
  b.clips = ["raw", "improved"].map((version) => ({ b, version, out: path.join(b.dir, `${version}-${b.model}.mp4`) }));
}
const todoRewrites = briefs.filter((b) => !existsSync(b.promptFile));
const todoClips = briefs.flatMap((b) => b.clips).filter((c) => !existsSync(c.out));
const expected = todoRewrites.length * PRICE.rewrite + todoClips.reduce((s, c) => s + PRICE[c.b.model], 0);
const before = (await readLog(LOG)).filter((r) => r.id.startsWith("A3-")).reduce((s, r) => s + (Number(r.cost_usd) || 0), 0);

console.log(`Batch ${BATCH}${MOCK ? " (MOCK: nothing is generated or spent)" : ""}`);
console.log(`${briefs.length} brief(s): ${briefs.length * 2} clips (${todoClips.length} to make), ${todoRewrites.length} rewrite(s) to make.`);
if (!MOCK) console.log(`Expected cost: about $${expected.toFixed(2)} before retries. Already logged for Axis 3: $${before.toFixed(2)}.`);
if (args["dry-run"]) {
  for (const m of ["hailuo", "seedance", "wan"]) console.log(`  ${m}: ${todoClips.filter((c) => c.b.model === m).length} clips, about $${(todoClips.filter((c) => c.b.model === m).length * PRICE[m]).toFixed(2)}`);
  process.exit(0);
}
const BUDGET = Number(args.budget);
if (!MOCK && !(BUDGET > 0)) fail("A real run needs --budget <USD>, the amount the Client has approved for Axis 3.");
if (!MOCK && before + expected > BUDGET) fail(`This run could take Axis 3 spend to about $${(before + expected).toFixed(2)}, above the budget of $${BUDGET}.`);
if (!MOCK && !process.env.FAL_KEY) fail("FAL_KEY is not set.");

// ---------- generate ----------
const log = await logger(LOG, 3);
const rel = (f) => path.relative(ROOT, f);
let committed = before;
let failed = 0;

async function generate({ out, price, approach, model, settings, input, label, job }) {
  if (!MOCK && committed + price > BUDGET) {
    console.log(`  BUDGET REACHED: ${label} not started.`);
    return;
  }
  committed += price;
  await mkdir(path.dirname(out), { recursive: true });
  const t0 = Date.now();
  const datetime_utc = new Date().toISOString();
  let status = "completed";
  let note = "";
  try {
    note = (await job()) ?? "";
  } catch (err) {
    status = "failed";
    failed++;
    note = `; error="${String(err.message).slice(0, 160)}"`;
    console.log(`  FAILED ${label}: ${err.message}`);
  }
  await log({ datetime_utc, approach, model, prompt_and_settings: `${settings}; batch=${BATCH}${note}`, input, output_file: status === "completed" ? rel(out) : "", time_s: Math.round((Date.now() - t0) / 100) / 10, status });
  if (status === "completed") console.log(`  ${label} done (${Math.round((Date.now() - t0) / 1000)} s)`);
}

// Rewrites first: the improved clip of a brief needs its prompt.
await pool(todoRewrites, Number(args.concurrency ?? 6), async (b) => {
  await generate({
    out: b.promptFile,
    price: PRICE.rewrite,
    approach: "prompt-rewrite",
    model: REWRITE_MODEL,
    settings: `brief=${b.n}; endpoint=${REWRITE_ENDPOINT}; model=${REWRITE_MODEL}; reasoning=true; instruction="${instruction}"`,
    input: b.brief,
    label: `brief ${b.n} rewrite`,
    job: async () => {
      const result = MOCK
        ? { output: `Mock rewrite of: ${b.brief}`, usage: { cost: 0 } }
        : // `reasoning: true` is required: the endpoint rejects this model with it off. All else is left at default.
          await falRun(REWRITE_ENDPOINT, { model: REWRITE_MODEL, system_prompt: instruction, prompt: b.brief, reasoning: true });
      const text = result.output?.trim();
      if (!text) throw new Error("The rewriting model returned no text.");
      await writeFile(b.promptFile, text + "\n");
      return `; words=${text.split(/\s+/).length}; reported_cost=${result.usage?.cost ?? "none"}`;
    },
  });
});

await pool(todoClips, Number(args.concurrency ?? 6), async (c) => {
  const { b, version, out } = c;
  const label = `brief ${b.n} ${version} ${b.model}`;
  if (version === "improved" && !existsSync(b.promptFile)) return console.log(`  ${label}: skipped, its rewrite is missing`);
  const prompt = version === "raw" ? b.brief : (await readFile(b.promptFile, "utf8")).trim();
  const endpoint = FAL_VIDEO_MODELS[b.model].text;
  const body = clipBody(b.model, prompt);
  const shown = Object.fromEntries(Object.entries(body).filter(([k]) => k !== "prompt"));
  await generate({
    out,
    price: PRICE[b.model],
    approach: version === "raw" ? "raw-brief" : "improved-prompt",
    model: `fal:${b.model}`,
    settings: `brief=${b.n}; version=${version}; endpoint=${endpoint}; settings=${JSON.stringify(shown)}; prompt="${prompt}"`,
    input: version === "raw" ? "brief as typed" : rel(b.promptFile),
    label,
    job: async () => {
      if (MOCK) {
        await run("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=360x640:rate=24", "-t", "3", "-pix_fmt", "yuv420p", out]);
        return;
      }
      const result = await falRun(endpoint, body);
      if (!result.video?.url) throw new Error("fal finished without a video file.");
      await download(result.video.url, out);
    },
  });
});

// ---------- costs ----------
if (!MOCK) {
  for (let attempt = 1; attempt <= 4; attempt++) {
    console.log(`Reading costs from fal (attempt ${attempt} of 4)...`);
    await new Promise((r) => setTimeout(r, attempt === 1 ? 90_000 : 60_000));
    if ((await fillCosts(BATCH)) === 0) break;
    if (attempt === 4) console.log('Some costs are still blank. Run "npm run axis3 -- --fill-costs" later.');
  }
}
console.log(`\nBatch ${BATCH} finished, ${failed} failed. Log: ${rel(LOG)}   Outputs: ${rel(OUT)}`);

// ---------- helpers ----------
function fail(msg) {
  console.error(`Error: ${msg}`);
  process.exit(1);
}

/** What one log row should account for in fal's unit. null = can't be worked out. */
async function quantity(row, unit) {
  if (unit === "seconds") return row.model === "fal:hailuo" ? 6 : row.model === "fal:wan" ? WAN_FRAMES / 16 : null;
  if (unit === "1m tokens") {
    const info = await run("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height,nb_frames", "-of", "csv=p=0", row.output_file]);
    const [w, h, frames] = info.trim().split(",").map(Number);
    return (w * h * frames) / 1024 / 1_000_000;
  }
  return null;
}

/** fal reports spend per endpoint and time, so a batch's spend is shared by each row's billed quantity. */
async function fillCosts(onlyBatch) {
  const rows = await readLog(LOG);
  const groups = new Map();
  for (const r of rows) {
    const endpoint = /endpoint=([^;]+);/.exec(r.prompt_and_settings)?.[1];
    const batch = /batch=(\d+)/.exec(r.prompt_and_settings)?.[1];
    if (!r.id.startsWith("A3-") || !endpoint || !batch || (onlyBatch && batch !== onlyBatch) || r.cost_usd !== "" || r.status !== "completed") continue;
    const k = `${batch}|${endpoint}`;
    if (!groups.has(k)) groups.set(k, { endpoint, rows: [] });
    groups.get(k).rows.push(r);
  }
  let pending = 0;
  for (const [k, g] of groups) {
    const starts = g.rows.map((r) => Date.parse(r.datetime_utc));
    const ends = g.rows.map((r, i) => starts[i] + Number(r.time_s || 0) * 1000);
    const billed = BILLED_AS[g.endpoint] ?? g.endpoint;
    const usage = await falUsage(billed, new Date(Math.min(...starts) - 60_000), new Date(Math.max(...ends) + 120_000));
    await new Promise((r) => setTimeout(r, 2000));
    if (!usage) {
      console.log(`  ${k}: no charge posted yet.`);
      pending++;
      continue;
    }
    let weights;
    if (g.endpoint === REWRITE_ENDPOINT) {
      // Billed per request in its own unit: shared by the cost each response reported, and checked against it.
      weights = g.rows.map((r) => Number(/reported_cost=([\d.e-]+)/.exec(r.prompt_and_settings)?.[1]));
      const reported = weights.reduce((a, b) => a + b, 0);
      if (!weights.every((w) => w > 0) || Math.abs(usage.cost - reported) > Math.max(0.002, reported * 0.2)) {
        console.log(`  ${k}: NOT FILLED. fal billed $${usage.cost}; the responses reported $${reported || "nothing"}. Check fal's usage page.`);
        pending++;
        continue;
      }
    } else {
      weights = [];
      for (const r of g.rows) weights.push(await quantity(r, usage.unit));
      const expectedQuantity = weights.reduce((a, b) => a + b, 0);
      if (weights.some((w) => w === null) || Math.abs(usage.quantity - expectedQuantity) > Math.max(0.001, expectedQuantity * 0.02)) {
        console.log(`  ${k}: NOT FILLED. fal billed ${usage.quantity} ${usage.unit} ($${usage.cost}) but these ${g.rows.length} row(s) account for ${expectedQuantity.toFixed(4)}. Rejected requests may be billed too: check fal's usage page.`);
        pending++;
        continue;
      }
    }
    const total = weights.reduce((a, b) => a + b, 0);
    g.rows.forEach((r, i) => {
      r.cost_usd = String(Math.round(((usage.cost * weights[i]) / total) * 1_000_000) / 1_000_000);
      if (billed !== g.endpoint) r.prompt_and_settings += `; billed_as=${billed}`;
    });
    console.log(`  ${k}: $${usage.cost} (${usage.quantity} ${usage.unit}) shared over ${g.rows.length} row(s)`);
  }
  if (groups.size) await writeLog(LOG, rows);
  return pending;
}
