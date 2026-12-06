// Axis 1 runner: visual consistency across shots. 6 products x 4 shots x 4 approaches x 3 models.
// Plan and approach definitions: docs/axis1-plan.md.
//
// Run:  npm run axis1 -- --help
//
// Every generation (keyframe image or clip) is one line in data/test-log.csv (ID A1-NNN), written when it
// happens. Outputs stay in data/axis1/out/ (out-mock/ for --mock). Re-running skips what already exists.
// Every first result is used: nothing is regenerated or picked from several tries.

import { existsSync } from "node:fs";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { falUsage } from "../src/lib/ads/cost.ts";
import { FAL_VIDEO_MODELS } from "../src/lib/providers/fal-models.ts";
import { dataUri, download, falRun, logger, parseArgs, pool, readLog, run, writeLog } from "./lib/fal-run.mjs";

const HELP = `
Usage: npm run axis1 -- [options]

  --only P01,P06      only these products (default: the six; alternates only when named)
  --shots 1,2         only these shot numbers (default 1,2,3,4)
  --approaches 1,2    1 baseline | 2 reference image | 3 fixed keyframes | 4 combined (default all)
  --models hailuo     hailuo,seedance,wan (default all)
  --budget 70         required for a real run: Axis 1 spend in USD that must not be passed
  --concurrency 3     jobs at the same time (default 3)
  --dry-run           print the plan and expected cost; nothing is generated or spent
  --mock              run with fake images and clips; spends nothing
  --fill-costs        fill blank cost cells from fal's usage API, then stop

Test run from the plan:  npm run axis1 -- --only P01 --shots 1 --budget 5
`;

const args = parseArgs(process.argv.slice(2));
if (args.help) {
  console.log(HELP);
  process.exit(0);
}

const ROOT = process.cwd();
const MOCK = !!args.mock;
const LOG = path.join(ROOT, "data", MOCK ? "test-log.mock.csv" : "test-log.csv");
const OUT = path.join(ROOT, "data", "axis1", MOCK ? "out-mock" : "out");
const BATCH = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 12);

const APPROACHES = {
  1: "baseline-text-only",
  2: "reference-image",
  3: "fixed-keyframes",
  4: "combined-reference-keyframes",
};
const IMAGE_MODEL = { make: "fal-ai/nano-banana", edit: "fal-ai/nano-banana/edit" };
/** Expected USD per generation, from fal's price list read on 2 Dec 2026. Real costs are read from billing. */
const PRICE = { hailuo: 0.27, seedance: 0.063, wan: 0.245, "seedance-pro": 0.157, "wan-turbo": 0.1, "wan-vace": 0.245, image: 0.0398 };
const WAN_FRAMES = 49; // 3 s at 16 fps
const BILLED_AS = {
  "fal-ai/bytedance/seedance/v1/lite/text-to-video": "fal-ai/bytedance/seedance/v1/pro/fast/text-to-video",
  "fal-ai/bytedance/seedance/v1/lite/image-to-video": "fal-ai/bytedance/seedance/v1/pro/fast/image-to-video",
};
const MOVE = "The camera moves slowly closer. The product does not change. Soft studio lighting. No text, no new objects.";

/**
 * Candidate replacements for the keyframe approaches, tested after Seedance Lite (served by Pro Fast)
 * ignored the end frame and Wan 2.2 ignored the start frame. Run only when named with --models.
 */
const REPLACEMENTS = {
  "seedance-pro": {
    image: "fal-ai/bytedance/seedance/v1/pro/image-to-video",
    payload: ({ prompt, imageUrl }) => ({ prompt, image_url: imageUrl, resolution: "720p", duration: "3", aspect_ratio: "auto" }),
  },
  "wan-turbo": {
    image: "fal-ai/wan/v2.2-a14b/image-to-video/turbo",
    payload: ({ prompt, imageUrl }) => ({ prompt, image_url: imageUrl, resolution: "720p", aspect_ratio: "auto", enable_prompt_expansion: false }),
  },
};
REPLACEMENTS["wan-vace"] = {
  image: "fal-ai/wan-vace-14b",
  startField: "first_frame_url",
  endField: "last_frame_url",
  payload: ({ prompt, imageUrl }) => ({ prompt, first_frame_url: imageUrl, resolution: "720p", aspect_ratio: "auto", num_frames: WAN_FRAMES, frames_per_second: 16, enable_prompt_expansion: false }),
};
const SPECS = { ...FAL_VIDEO_MODELS, ...REPLACEMENTS };

/** Per model, the changes to the shared request body: shortest clip, and the keyframes. */
function clipBody(model, { prompt, start, end }) {
  const spec = SPECS[model];
  const body = spec.payload({ prompt, aspectRatio: "9:16", imageUrl: start });
  if (model === "seedance") {
    body.duration = "3";
    if (start) body.aspect_ratio = "auto"; // otherwise the input image is centre-cropped
  }
  if (model === "wan") {
    body.num_frames = WAN_FRAMES;
    if (start) body.aspect_ratio = "auto";
  }
  if (end) body[spec.endField ?? "end_image_url"] = end;
  return body;
}

if (args["fill-costs"]) {
  await fillCosts();
  process.exit(0);
}

// ---------- plan ----------
const all = JSON.parse(await readFile("data/axis1/products.json", "utf8"));
const only = args.only?.split(",").map((s) => s.trim());
const products = all.filter((p) => (only ? only.includes(p.id) : !p.alternate));
const shotNumbers = String(args.shots ?? "1,2,3,4").split(",").map(Number);
const approaches = String(args.approaches ?? "1,2,3,4").split(",").map(Number);
const models = String(args.models ?? "hailuo,seedance,wan").split(",").map((s) => s.trim());
if (products.length === 0) fail("No products to run.");
for (const a of approaches) if (!APPROACHES[a]) fail(`Unknown approach "${a}". Use 1 to 4.`);
for (const m of models) if (!PRICE[m] || !SPECS[m]) fail(`Unknown model "${m}". Use hailuo, seedance, wan, seedance-pro, wan-turbo or wan-vace.`);
if (approaches.includes(1) && models.some((m) => REPLACEMENTS[m])) fail("The replacement models are set up for image input only (approaches 2 to 4).");
for (const p of products) if (!existsSync(p.reference_photo)) fail(`${p.id}: reference photo missing (${p.reference_photo}). Run node scripts/axis2-crops.mjs.`);
for (const n of shotNumbers) if (![1, 2, 3, 4].includes(n)) fail(`Unknown shot "${n}". Use 1 to 4.`);

/** Keyframe images, shared by the three video models. */
const images = [];
const clips = [];
for (const p of products) {
  const dir = path.join(OUT, p.id);
  const kf = path.join(dir, "keyframes");
  const master = path.join(kf, "master.png");
  if (approaches.includes(3)) images.push({ p, out: master, kind: "master", prompt: `Studio product photograph of: ${p.product}. The whole product is visible, plain background, vertical 9:16.` });
  for (const n of shotNumbers) {
    const shot = p.shots[n - 1];
    const frames = {};
    for (const a of approaches.filter((x) => x >= 3)) {
      frames[a] = ["start", "end"].map((pos) => {
        const out = path.join(kf, `a${a}-shot${n}-${pos}.png`);
        const framing = pos === "start" ? shot.frame : `${shot.frame}, with the camera slightly closer`;
        images.push({ p, out, kind: `a${a}-shot${n}-${pos}`, source: a === 3 ? master : p.reference_photo, prompt: `Show exactly the same product as in this image, unchanged in shape, colour and details. New photograph: ${framing}. Vertical 9:16.` });
        return out;
      });
    }
    for (const a of approaches) {
      for (const m of models) {
        clips.push({ p, n, a, m, frames: frames[a], prompt: `${p.product}. ${shot.frame}. ${MOVE}`, out: path.join(dir, `a${a}-${m}-shot${n}.mp4`) });
      }
    }
  }
}

const todoImages = images.filter((t) => !existsSync(t.out));
const todoClips = clips.filter((t) => !existsSync(t.out));
const expected = todoImages.length * PRICE.image + todoClips.reduce((s, t) => s + PRICE[t.m], 0);
const before = (await readLog(LOG)).filter((r) => r.id.startsWith("A1-")).reduce((s, r) => s + (Number(r.cost_usd) || 0), 0);

console.log(`Batch ${BATCH}${MOCK ? " (MOCK: nothing is generated or spent)" : ""}`);
console.log(`${products.map((p) => p.id).join(", ")} x shots ${shotNumbers.join(",")} x approaches ${approaches.join(",")} x ${models.join("/")}`);
console.log(`${clips.length} clips (${todoClips.length} to make), ${images.length} keyframe images (${todoImages.length} to make).`);
if (!MOCK) console.log(`Expected cost: about $${expected.toFixed(2)} before retries. Already logged for Axis 1: $${before.toFixed(2)}.`);
if (args["dry-run"]) {
  for (const m of models) console.log(`  ${m}: ${todoClips.filter((t) => t.m === m).length} clips, about $${(todoClips.filter((t) => t.m === m).length * PRICE[m]).toFixed(2)}`);
  console.log(`  keyframe images: about $${(todoImages.length * PRICE.image).toFixed(2)}`);
  process.exit(0);
}
const BUDGET = Number(args.budget);
if (!MOCK && !(BUDGET > 0)) fail("A real run needs --budget <USD>, the amount the Client has approved for Axis 1.");
if (!MOCK && before + expected > BUDGET) fail(`This run could take Axis 1 spend to about $${(before + expected).toFixed(2)}, above the budget of $${BUDGET}.`);
if (!MOCK && !process.env.FAL_KEY) fail("FAL_KEY is not set.");

// ---------- generate ----------
const log = await logger(LOG, 1);
const rel = (f) => path.relative(ROOT, f);
let committed = before;
let failed = 0;

async function generate({ out, price, approach, model, settings, input, job, label }) {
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
    await job();
  } catch (err) {
    status = "failed";
    failed++;
    note = `; error="${String(err.message).slice(0, 160)}"`;
    console.log(`  FAILED ${label}: ${err.message}`);
  }
  await log({ datetime_utc, approach, model, prompt_and_settings: `${settings}; batch=${BATCH}${note}`, input, output_file: status === "completed" ? rel(out) : "", time_s: Math.round((Date.now() - t0) / 100) / 10, status });
  if (status === "completed") console.log(`  ${label} done (${Math.round((Date.now() - t0) / 1000)} s)`);
}

// Masters first, then the keyframes made from them, then the clips.
for (const stage of [todoImages.filter((t) => t.kind === "master"), todoImages.filter((t) => t.kind !== "master")]) {
  await pool(stage, Number(args.concurrency ?? 3), async (t) => {
    if (t.source && !existsSync(t.source)) return console.log(`  ${t.p.id} ${t.kind}: skipped, its source image is missing`);
    const endpoint = t.source ? IMAGE_MODEL.edit : IMAGE_MODEL.make;
    await generate({
      out: t.out,
      price: PRICE.image,
      approach: `keyframe-${t.kind}`,
      model: endpoint,
      settings: `product=${t.p.id}; endpoint=${endpoint}; aspect_ratio=9:16; prompt="${t.prompt}"`,
      input: t.source ? rel(path.resolve(t.source)) : "none (text only)",
      label: `${t.p.id} ${t.kind}`,
      job: async () => {
        if (MOCK) return run("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "color=c=gray:s=720x1280", "-frames:v", "1", t.out]);
        const body = { prompt: t.prompt, aspect_ratio: "9:16", num_images: 1, output_format: "png" };
        if (t.source) body.image_urls = [await dataUri(t.source)];
        const result = await falRun(endpoint, body);
        const url = result.images?.[0]?.url;
        if (!url) throw new Error("No image returned.");
        await download(url, t.out);
      },
    });
  });
}

await pool(todoClips, Number(args.concurrency ?? 3), async (t) => {
  const label = `${t.p.id} shot ${t.n} approach ${t.a} ${t.m}`;
  const inputs = t.a === 1 ? [] : t.a === 2 ? [t.p.reference_photo] : t.frames;
  if (inputs.some((f) => !existsSync(f))) return console.log(`  ${label}: skipped, a keyframe is missing`);
  const spec = SPECS[t.m];
  const endpoint = t.a === 1 ? spec.text : spec.image;
  const [start, end] = MOCK ? [] : await Promise.all(inputs.map(dataUri));
  const body = clipBody(t.m, { prompt: t.prompt, start, end });
  const shown = Object.fromEntries(Object.entries(body).filter(([k]) => !/(image|frame)_url$/.test(k) && k !== "prompt"));
  await generate({
    out: t.out,
    price: PRICE[t.m],
    approach: `${t.a}-${APPROACHES[t.a]}`,
    model: `fal:${t.m}`,
    settings: `product=${t.p.id}; shot=${t.n}; endpoint=${endpoint}; settings=${JSON.stringify(shown)}; prompt="${t.prompt}"`,
    input: inputs.length ? inputs.map((f) => rel(path.resolve(f))).join(" | ") : "none (text only)",
    label,
    job: async () => {
      if (MOCK) return run("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=360x640:rate=24", "-t", "3", "-pix_fmt", "yuv420p", t.out]);
      const result = await falRun(endpoint, body);
      if (!result.video?.url) throw new Error("fal finished without a video file.");
      await download(result.video.url, t.out);
    },
  });
});

// ---------- costs ----------
if (!MOCK) {
  for (let attempt = 1; attempt <= 4; attempt++) {
    console.log(`Reading costs from fal (attempt ${attempt} of 4)...`);
    await new Promise((r) => setTimeout(r, attempt === 1 ? 90_000 : 60_000));
    if ((await fillCosts(BATCH)) === 0) break;
    if (attempt === 4) console.log('Some costs are still blank. Run "npm run axis1 -- --fill-costs" later.');
  }
}
console.log(`\nBatch ${BATCH} finished, ${failed} failed. Log: ${rel(LOG)}   Outputs: ${rel(OUT)}`);

// ---------- helpers ----------
function fail(msg) {
  console.error(`Error: ${msg}`);
  process.exit(1);
}

/** What one log row should have been billed, in fal's unit. null = unit unknown, can't be checked. */
async function quantity(row, unit) {
  if (unit === "images" && row.approach.startsWith("keyframe")) return 1;
  if (unit === "videos") return 1;
  if (unit === "seconds") return row.model === "fal:hailuo" ? 6 : row.model === "fal:wan" || row.model === "fal:wan-vace" ? WAN_FRAMES / 16 : null;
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
    if (!r.id.startsWith("A1-") || !endpoint || !batch || (onlyBatch && batch !== onlyBatch) || r.cost_usd !== "" || r.status !== "completed") continue;
    const k = `${batch}|${endpoint}`;
    if (!groups.has(k)) groups.set(k, { endpoint, rows: [] });
    groups.get(k).rows.push(r);
  }
  let pending = 0;
  for (const [k, g] of groups) {
    const starts = g.rows.map((r) => Date.parse(r.datetime_utc));
    const ends = g.rows.map((r, i) => starts[i] + Number(r.time_s || 0) * 1000);
    let usage = null;
    let billed = g.endpoint;
    for (const id of [BILLED_AS[g.endpoint], g.endpoint].filter(Boolean)) {
      usage = await falUsage(id, new Date(Math.min(...starts) - 60_000), new Date(Math.max(...ends) + 120_000));
      await new Promise((r) => setTimeout(r, 2000));
      billed = id;
      if (usage) break;
    }
    if (!usage) {
      console.log(`  ${k}: no charge posted yet.`);
      pending++;
      continue;
    }
    const weights = [];
    for (const r of g.rows) weights.push(await quantity(r, usage.unit));
    const known = weights.every((w) => w !== null);
    const total = known ? weights.reduce((a, b) => a + b, 0) : g.rows.length;
    if (known && Math.abs(usage.quantity - total) > Math.max(0.001, total * 0.03)) {
      console.log(`  ${k}: NOT FILLED. fal billed ${usage.quantity} ${usage.unit} ($${usage.cost}) but these ${g.rows.length} row(s) account for ${total.toFixed(4)}. Try again later, or check fal's usage page.`);
      pending++;
      continue;
    }
    if (!known) console.log(`  ${k}: billing unit "${usage.unit}" can't be checked against the rows; shared equally.`);
    g.rows.forEach((r, i) => {
      r.cost_usd = String(Math.round(((usage.cost * (known ? weights[i] : 1)) / total) * 10000) / 10000);
      if (billed !== g.endpoint) r.prompt_and_settings += `; billed_as=${billed}`;
    });
    console.log(`  ${k}: $${usage.cost} (${usage.quantity} ${usage.unit}) shared over ${g.rows.length} row(s)`);
  }
  if (groups.size) await writeLog(LOG, rows);
  return pending;
}
