// Axis 2, variant C: variant B plus the consistency method chosen after Axis 1, "combined":
// each shot gets a start and an end keyframe made from the real product photo, and the clip is generated
// between them. Agreed by the Client on 3 December 2026 (reported by the Contractor).
//
//   npm run axis2c -- --dry-run
//   npm run axis2c -- --only P01,P02 --budget 50      test
//   npm run axis2c -- --budget 50                     all (existing files are skipped)
//   npm run axis2c -- --fill-costs
//
// Same shot prompts, French text, captions, music and edit as variants A and B. The voice file is a copy of
// the one in the product's variant B ad, so B and C sound identical and differ only in the pictures.
// Video models: Hailuo for odd-numbered products (as in A and B); Seedance 1.0 Pro for even-numbered ones,
// because the Seedance version used in A and B ignores the end frame. Every first result is used.

import { existsSync } from "node:fs";
import { copyFile, mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { buildAiAd } from "../src/lib/ads/assemble.ts";
import { falUsage } from "../src/lib/ads/cost.ts";
import { dataUri, download, falRun, logger, parseArgs, pool, readLog, run, writeLog } from "./lib/fal-run.mjs";

const args = parseArgs(process.argv.slice(2));
const ROOT = process.cwd();
const MOCK = !!args.mock;
const LOG = path.join(ROOT, "data", MOCK ? "test-log.mock.csv" : "test-log.csv");
const OUT = path.join(ROOT, "data", "axis2", MOCK ? "out-mock" : "out");
const BATCH = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 12);
const EDIT = "fal-ai/nano-banana/edit";
/** Same wording as variants A and B. */
const MOTION =
  "Camera stays in place, with only a very slow, slight push-in. No rotation, no orbit, no change of viewpoint. The product does not move or turn. Soft studio lighting. No text, no new objects.";
const MODELS = {
  hailuo: {
    endpoint: "fal-ai/minimax/hailuo-02/standard/image-to-video",
    price: 0.27,
    body: (prompt, start, end) => ({ prompt, duration: "6", prompt_optimizer: false, resolution: "768P", image_url: start, end_image_url: end }),
  },
  "seedance-pro": {
    endpoint: "fal-ai/bytedance/seedance/v1/pro/image-to-video",
    price: 0.262,
    // 5 s as in variant B.
    body: (prompt, start, end) => ({ prompt, resolution: "720p", duration: "5", aspect_ratio: "auto", image_url: start, end_image_url: end }),
  },
};
const IMAGE_PRICE = 0.0398;

if (args["fill-costs"]) {
  await fillCosts();
  process.exit(0);
}

const only = args.only?.split(",").map((s) => s.trim());
const products = JSON.parse(await readFile("data/axis2/products.json", "utf8")).filter((p) => !only || only.includes(p.id));
if (products.length === 0) fail("No products to run.");
const ads = products.map((p) => {
  const dir = path.join(OUT, `${p.id}-C`);
  const model = Number(p.id.slice(1)) % 2 ? "hailuo" : "seedance-pro";
  const voice = path.join("data/axis2/out", `${p.id}-B`, "voice.mp3");
  if (!existsSync(voice)) fail(`Missing the variant B voice: ${voice}`);
  const shots = p.shots.map((s, i) => {
    if (!existsSync(s.photo)) fail(`Missing photo ${s.photo}. Run node scripts/axis2-crops.mjs.`);
    const frames = ["start", "end"].map((pos) => ({
      pos,
      out: path.join(dir, "keyframes", `shot${i + 1}-${pos}.png`),
      // The shot description is repeated so that details such as skin tone are asked for in the keyframes too.
      prompt: `Show exactly the same product as in this image, unchanged in shape, colour and details. New photograph: ${s.prompt}${pos === "end" ? " The camera is very slightly closer." : ""} Vertical 9:16.`,
    }));
    return { n: i + 1, photo: s.photo, prompt: `${s.prompt.trim()} ${MOTION}`, frames, clip: path.join(dir, `clip-${i + 1}.mp4`) };
  });
  return { p, dir, model, voice, shots };
});

const shotsAll = ads.flatMap((a) => a.shots.map((s) => ({ a, s })));
const todoFrames = shotsAll.flatMap(({ a, s }) => s.frames.filter((f) => !existsSync(f.out)).map((f) => ({ a, s, f })));
const todoClips = shotsAll.filter(({ s }) => !existsSync(s.clip));
const expected = todoFrames.length * IMAGE_PRICE + todoClips.reduce((n, { a }) => n + MODELS[a.model].price, 0);
const before = (await readLog(LOG)).filter((r) => r.id.startsWith("A2-")).reduce((n, r) => n + (Number(r.cost_usd) || 0), 0);
console.log(`Batch ${BATCH}${MOCK ? " (MOCK: nothing is generated or spent)" : ""}`);
console.log(`${ads.length} ad(s): ${todoFrames.length} keyframes and ${todoClips.length} clips to make.`);
if (!MOCK) console.log(`Expected cost: about $${expected.toFixed(2)} before retries. Already logged for Axis 2: $${before.toFixed(2)}.`);
if (args["dry-run"]) process.exit(0);
const BUDGET = Number(args.budget);
if (!MOCK && !(BUDGET > 0)) fail("A real run needs --budget <USD>, the Axis 2 spend that must not be passed.");
if (!MOCK && before + expected > BUDGET) fail(`This could take Axis 2 spend to about $${(before + expected).toFixed(2)}, above $${BUDGET}.`);
if (!MOCK && !process.env.FAL_KEY) fail("FAL_KEY is not set.");

const log = await logger(LOG, 2);
const rel = (f) => path.relative(ROOT, path.resolve(f));
let failed = 0;
async function step({ approach, model, settings, input, out, label, job }) {
  const t0 = Date.now();
  const datetime_utc = new Date().toISOString();
  let status = "completed";
  let note = "";
  try {
    await mkdir(path.dirname(out), { recursive: true });
    await job();
  } catch (err) {
    status = "failed";
    failed++;
    note = `; error="${String(err.message).slice(0, 160)}"`;
    console.log(`  FAILED ${label}: ${err.message}`);
  }
  await log({ datetime_utc, approach, model, prompt_and_settings: `${settings}; batch=${BATCH}${note}`, input, output_file: status === "completed" ? rel(out) : "", time_s: Math.round((Date.now() - t0) / 100) / 10, status, ...(model === "ffmpeg" && { cost_usd: 0 }) });
  if (status === "completed") console.log(`  ${label} done (${Math.round((Date.now() - t0) / 1000)} s)`);
}

const concurrency = Number(args.concurrency ?? 6);
await pool(todoFrames, concurrency, ({ a, s, f }) =>
  step({
    approach: `keyframe-C-shot${s.n}-${f.pos}`,
    model: EDIT,
    settings: `product=${a.p.id}; variant=C; shot=${s.n}; endpoint=${EDIT}; aspect_ratio=9:16; prompt="${f.prompt}"`,
    input: s.photo,
    out: f.out,
    label: `${a.p.id} shot ${s.n} ${f.pos} keyframe`,
    job: async () => {
      if (MOCK) return run("ffmpeg", ["-v", "error", "-y", "-i", s.photo, "-vf", "scale=720:1280:force_original_aspect_ratio=decrease,pad=720:1280:(ow-iw)/2:(oh-ih)/2", "-frames:v", "1", f.out]);
      const result = await falRun(EDIT, { prompt: f.prompt, image_urls: [await dataUri(s.photo)], aspect_ratio: "9:16", num_images: 1, output_format: "png" });
      if (!result.images?.[0]?.url) throw new Error("No image returned.");
      await download(result.images[0].url, f.out);
    },
  }),
);
await pool(todoClips, concurrency, async ({ a, s }) => {
  const label = `${a.p.id} shot ${s.n} clip (${a.model})`;
  if (s.frames.some((f) => !existsSync(f.out))) return console.log(`  ${label}: skipped, a keyframe is missing`);
  const m = MODELS[a.model];
  const { prompt, image_url, end_image_url, ...shown } = m.body(s.prompt, "start", "end");
  await step({
    approach: "C-combined-keyframes",
    model: `fal:${a.model}`,
    settings: `product=${a.p.id}; variant=C; shot=${s.n}; endpoint=${m.endpoint}; settings=${JSON.stringify(shown)}; prompt="${s.prompt}"`,
    input: s.frames.map((f) => rel(f.out)).join(" | "),
    out: s.clip,
    label,
    job: async () => {
      if (MOCK) return run("ffmpeg", ["-v", "error", "-y", "-loop", "1", "-i", s.frames[0].out, "-t", "5", "-r", "24", "-pix_fmt", "yuv420p", s.clip]);
      const [start, end] = await Promise.all(s.frames.map((f) => dataUri(f.out)));
      const result = await falRun(m.endpoint, m.body(s.prompt, start, end));
      if (!result.video?.url) throw new Error("fal finished without a video file.");
      await download(result.video.url, s.clip);
    },
  });
});

const music = existsSync("assets/music/track.mp3") ? path.resolve("assets/music/track.mp3") : undefined;
for (const a of ads) {
  const out = path.join(a.dir, "ad.mp4");
  if (existsSync(out)) continue;
  if (a.shots.some((s) => !existsSync(s.clip))) {
    console.log(`  ${a.p.id}-C: ad not built, a clip is missing`);
    continue;
  }
  await step({
    approach: "ad-assembly-C",
    model: "ffmpeg",
    settings: `product=${a.p.id}; variant=C; format=9:16; shots=${a.shots.length}; voice file copied from ${a.p.id}-B; music=${music ? path.basename(music) : "none"}`,
    input: a.p.id,
    out,
    label: `${a.p.id}-C ad`,
    job: async () => {
      const voice = path.join(a.dir, "voice.mp3");
      await copyFile(a.voice, voice);
      await buildAiAd({ dir: a.dir, clips: a.shots.map((s) => path.resolve(s.clip)), format: "9:16", captions: { hook: a.p.hook, cta: a.p.cta }, audio: path.resolve(voice), music, out: path.resolve(out) });
    },
  });
}

if (!MOCK && (todoFrames.length || todoClips.length)) {
  for (let attempt = 1; attempt <= 4; attempt++) {
    console.log(`Reading costs from fal (attempt ${attempt} of 4)...`);
    await new Promise((r) => setTimeout(r, attempt === 1 ? 90_000 : 60_000));
    if ((await fillCosts(BATCH)) === 0) break;
    if (attempt === 4) console.log('Some costs are still blank. Run "npm run axis2c -- --fill-costs" later.');
  }
}
console.log(`\nBatch ${BATCH} finished, ${failed} failed. Outputs: ${rel(OUT)}`);

function fail(msg) {
  console.error(`Error: ${msg}`);
  process.exit(1);
}

async function quantity(row, unit) {
  if (unit === "images") return 1;
  if (unit === "seconds") return 6;
  if (unit === "1m tokens") {
    const info = await run("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height,nb_frames", "-of", "csv=p=0", row.output_file]);
    const [w, h, frames] = info.trim().split(",").map(Number);
    return (w * h * frames) / 1024 / 1_000_000;
  }
  return null;
}

/** A batch's spend per endpoint is shared over its rows, only if fal billed what the rows account for. */
async function fillCosts(onlyBatch) {
  const rows = await readLog(LOG);
  const groups = new Map();
  for (const r of rows) {
    const endpoint = /endpoint=([^;]+);/.exec(r.prompt_and_settings)?.[1];
    const batch = /batch=(\d+)/.exec(r.prompt_and_settings)?.[1];
    if (!r.id.startsWith("A2-") || !/variant=C;/.test(r.prompt_and_settings) || !endpoint || !batch || (onlyBatch && batch !== onlyBatch) || r.cost_usd !== "" || r.status !== "completed") continue;
    const k = `${batch}|${endpoint}`;
    if (!groups.has(k)) groups.set(k, { endpoint, rows: [] });
    groups.get(k).rows.push(r);
  }
  let pending = 0;
  for (const [k, g] of groups) {
    const starts = g.rows.map((r) => Date.parse(r.datetime_utc));
    const ends = g.rows.map((r, i) => starts[i] + Number(r.time_s || 0) * 1000);
    const usage = await falUsage(g.endpoint, new Date(Math.min(...starts) - 60_000), new Date(Math.max(...ends) + 120_000));
    await new Promise((r) => setTimeout(r, 2000));
    if (!usage) {
      console.log(`  ${k}: no charge posted yet.`);
      pending++;
      continue;
    }
    const weights = [];
    for (const r of g.rows) weights.push(await quantity(r, usage.unit));
    const total = weights.reduce((x, y) => x + y, 0);
    if (weights.some((w) => w === null) || Math.abs(usage.quantity - total) > Math.max(0.001, total * 0.02)) {
      console.log(`  ${k}: NOT FILLED. fal billed ${usage.quantity} ${usage.unit} ($${usage.cost}); these ${g.rows.length} row(s) account for ${total.toFixed(4)}.`);
      pending++;
      continue;
    }
    g.rows.forEach((r, i) => (r.cost_usd = String(Math.round(((usage.cost * weights[i]) / total) * 1_000_000) / 1_000_000)));
    console.log(`  ${k}: $${usage.cost} (${usage.quantity} ${usage.unit}) shared over ${g.rows.length} row(s)`);
  }
  if (groups.size) await writeLog(LOG, rows);
  return pending;
}
