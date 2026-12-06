// Axis 2 batch runner: product page -> finished ad, for each pipeline variant.
//
//   Variant A (baseline): script -> text-to-video, no reference image
//   Variant B:            script -> image-to-video from the product photos
//   Variant C:            B + the best consistency method from Axis 1 (not built: waits for Axis 1 results)
//
// Run:  npm run axis2 -- --help
//
// Every generation is one line in data/test-log.csv (ID A2-NNN), written when it happens.
// Outputs are kept in data/axis2/out/<product>-<variant>/ (out-mock/ for --mock). Re-running skips what already
// exists, so a stopped batch never pays twice for the same clip.

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { buildAiAd, buildClassicAd, plan } from "../src/lib/ads/assemble.ts";
import { falUsage } from "../src/lib/ads/cost.ts";
import { synthesizeVoice, TTS_MODELS } from "../src/lib/ads/tts.ts";
import { FAL_VIDEO_MODELS } from "../src/lib/providers/fal-models.ts";

const HELP = `
Usage: npm run axis2 -- [options]

  --products <file>     product list (default data/axis2/products.json; see products.example.json)
  --variants A,B        which variants to run (default A,B; C waits for Axis 1)
  --only P01,P07        only these products (default: all)
  --models hailuo       video model(s): hailuo | seedance | wan. Several, comma-separated, rotate across
                        products (a product keeps one model in all its variants). Default hailuo.
  --budget 50           refuse to start, or stop starting new clips, past this Axis 2 spend in USD (default 50)
  --format 9:16         ad format: 9:16 | 16:9 (default 9:16)
  --concurrency 3       clips generated at the same time (default 3)
  --classic             also build the classic slideshow ad (for the Axis 8 survey products)
  --dry-run             print the plan and expected cost; nothing is generated or spent
  --mock                run the whole pipeline with fake clips and voice; spends nothing,
                        writes to data/test-log.mock.csv
  --fill-costs          fill blank cost cells in the log from fal's usage API, then stop
`;

const args = parseArgs(process.argv.slice(2));
if (args.help) {
  console.log(HELP);
  process.exit(0);
}

const ROOT = process.cwd();
const MOCK = !!args.mock;
const LOG = path.join(ROOT, "data", MOCK ? "test-log.mock.csv" : "test-log.csv");
const OUT = path.join(ROOT, "data", "axis2", MOCK ? "out-mock" : "out");
const csv = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
const HEADER = ["id", "datetime_utc", "axis", "approach", "model", "prompt_and_settings", "input", "output_file", "time_s", "cost_usd", "status", "score"];
const FORMAT = args.format ?? "9:16";
const MODELS = (args.models ?? args.model ?? "hailuo").split(",").map((m) => m.trim());
const BUDGET = Number(args.budget ?? 50);
const VARIANTS = (args.variants ?? "A,B").split(",").map((v) => v.trim().toUpperCase());
const CONCURRENCY = Number(args.concurrency ?? 3);
const BATCH = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 12); // e.g. 202612011430
const SERVICES = (process.env.AXIS2_TTS ?? "elevenlabs,minimax,gemini").split(",").map((s) => s.trim());
const QUEUE_HOST = "queue.fal.run";
/** fal redirects these deprecated endpoints and bills them under the model that really answers. */
const BILLED_AS = {
  "fal-ai/bytedance/seedance/v1/lite/text-to-video": "fal-ai/bytedance/seedance/v1/pro/fast/text-to-video",
  "fal-ai/bytedance/seedance/v1/lite/image-to-video": "fal-ai/bytedance/seedance/v1/pro/fast/image-to-video",
};
/** Seconds a clip bills for, per model (Hailuo 6 s; Wan 81 frames at 16 fps; Seedance 5 s). */
const BILLED_SECONDS = { hailuo: 6, wan: 81 / 16, seedance: 5 };
/** Same text for A and B: only the reference photo differs, as the protocol requires. */
const MOTION =
  "Camera stays in place, with only a very slow, slight push-in. No rotation, no orbit, no change of viewpoint. The product does not move or turn. Soft studio lighting. No text, no new objects.";

if (!["9:16", "16:9"].includes(FORMAT)) fail(`--format must be 9:16 or 16:9`);
for (const m of MODELS) if (!FAL_VIDEO_MODELS[m]) fail(`Unknown model "${m}". Use hailuo, seedance or wan.`);
if (VARIANTS.includes("C")) fail("Variant C needs the best consistency method from Axis 1, which isn't decided yet. Run A,B for now.");
for (const v of VARIANTS) if (!["A", "B"].includes(v)) fail(`Unknown variant "${v}".`);
for (const s of SERVICES) if (!TTS_MODELS[s]) fail(`Unknown text-to-speech service "${s}" in AXIS2_TTS. Known: ${Object.keys(TTS_MODELS).join(", ")}`);

if (args["fill-costs"]) {
  await fillCosts();
  process.exit(0);
}

// ---------- plan ----------
const file = args.products ?? "data/axis2/products.json";
if (!existsSync(file)) fail(`No product list at ${file}. Copy data/axis2/products.example.json and fill it in.`);
let products = JSON.parse(await readFile(file, "utf8"));
if (args.only) {
  const keep = new Set(args.only.split(",").map((s) => s.trim()));
  products = products.filter((p) => keep.has(p.id));
}
if (products.length === 0) fail("No products to run.");
products.forEach(validate);

/** One ad per product x variant. The voice service rotates so each service voices a similar share. */
// Model and voice follow the product number, so --only or a missing product never changes them.
const ads = products.flatMap((p) => {
  const pi = Number(p.id.replace(/\D/g, "")) - 1;
  return VARIANTS.map((v, vi) => ({
    key: `${p.id}-${v}`,
    product: p,
    variant: v,
    service: SERVICES[(pi + vi) % SERVICES.length],
    model: MODELS[pi % MODELS.length],
    dir: path.join(OUT, `${p.id}-${v}`),
  }));
});
const clipCount = ads.reduce((n, a) => n + a.product.shots.length, 0);

console.log(`Batch ${BATCH}${MOCK ? " (MOCK: nothing is generated or spent)" : ""}`);
console.log(`${products.length} product(s) x variants ${VARIANTS.join(",")} = ${ads.length} ads, ${clipCount} clips, model(s) ${MODELS.join("/")}, ${FORMAT}, voices ${SERVICES.join("/")}`);
const prices = {}; // "model|variant" -> expected USD per clip
for (const m of MODELS) for (const v of VARIANTS) prices[`${m}|${v}`] = MOCK ? 0 : await clipPrice(m, v);
const expected = ads.reduce((n, a) => n + a.product.shots.length * (prices[`${a.model}|${a.variant}`] ?? 0), 0);
const before = await spentBefore();
if (!MOCK) {
  for (const [k, p] of Object.entries(prices)) console.log(`  ${k.replace("|", " variant ")}: ${p === null ? "price unknown" : `about $${p.toFixed(3)} per clip`}`);
  const unknown = Object.values(prices).some((p) => p === null);
  console.log(`Expected video cost this batch: about $${expected.toFixed(2)}${unknown ? " (some prices unknown, so the real total is higher)" : ""}, before retries. Already logged for Axis 2: $${before.toFixed(2)}. Budget: $${BUDGET}.`);
}
if (args["dry-run"]) {
  for (const a of ads) console.log(`  ${a.key}: ${a.product.shots.length} shots, ${a.model}, voice ${a.service}, ${a.variant === "A" ? "text-to-video" : "image-to-video"}`);
  process.exit(0);
}
if (!MOCK && Object.values(prices).some((p) => p === null)) fail("Could not read the price of every model from fal, so the cost can't be checked against the budget. Nothing was started.");
if (!MOCK && before + expected > BUDGET) fail(`This batch could take Axis 2 spend to about $${(before + expected).toFixed(2)}, above the $${BUDGET} budget. Reduce the batch, or raise it with --budget.`);
if (!MOCK && !process.env.FAL_KEY) fail("FAL_KEY is not set (use: node --env-file=.env.local, which `npm run axis2` does).");

// ---------- log ----------
let counter = await lastId();
const rows = []; // this batch's log rows, kept to fill costs at the end
async function log(row) {
  const r = { ...row, id: `A2-${String(++counter).padStart(3, "0")}`, datetime_utc: row.datetime_utc ?? new Date().toISOString() };
  const line = HEADER.map((h) => csv(r[h] ?? "")).join(",") + "\n";
  await mkdir(path.dirname(LOG), { recursive: true });
  await appendFile(LOG, (existsSync(LOG) ? "" : HEADER.map(csv).join(",") + "\n") + line);
  rows.push(r);
  return r.id;
}

// ---------- clips (concurrent) ----------
const tasks = [];
for (const a of ads) {
  await mkdir(a.dir, { recursive: true });
  a.clips = a.product.shots.map((shot, i) => path.join(a.dir, `clip-${i + 1}.mp4`));
  a.product.shots.forEach((shot, i) => {
    if (!existsSync(a.clips[i])) tasks.push({ ad: a, shot, i, out: a.clips[i] });
  });
}
console.log(`${tasks.length} clip(s) to generate, ${clipCount - tasks.length} already on disk.`);
let committed = before; // logged spend + clips already started in this batch, at expected prices
let budgetStop = false;
await pool(tasks, CONCURRENCY, async (t) => {
  const { ad, shot, i, out } = t;
  const spec = FAL_VIDEO_MODELS[ad.model];
  const unit = prices[`${ad.model}|${ad.variant}`] ?? 0;
  if (!MOCK && committed + unit > BUDGET) {
    if (!budgetStop) console.log(`\nBUDGET REACHED: another clip would take Axis 2 spend above $${BUDGET}. No new clips will start. The Client must be told.\n`);
    budgetStop = true;
    return;
  }
  committed += unit;
  const started = Date.now();
  const created = new Date().toISOString();
  const endpoint = ad.variant === "A" ? spec.text : spec.image;
  const prompt = `${shot.prompt.trim()} ${MOTION}`;
  let status = "completed";
  let note = "";
  try {
    if (MOCK) await mockClip(shot, out);
    else {
      const imageUrl = ad.variant === "B" ? await dataUri(shot.photo) : undefined;
      const body = spec.payload({ prompt, aspectRatio: FORMAT, imageUrl });
      // Seedance centre-crops a photo to the requested ratio, cutting the product off. Keep the
      // photo's own shape; the assembly step fits it into the ad format.
      if (imageUrl && ad.model === "seedance") body.aspect_ratio = "auto";
      const url = await generateClip(endpoint, body);
      await writeFile(out, Buffer.from(await (await fetch(url)).arrayBuffer()));
    }
  } catch (err) {
    status = "failed";
    note = `; error="${String(err.message).slice(0, 160)}"`;
    console.log(`  FAILED ${ad.key} shot ${i + 1}: ${err.message}`);
  }
  await log({
    datetime_utc: created,
    axis: 2,
    approach: ad.variant === "A" ? "A-baseline-text-to-video" : "B-image-to-video",
    model: `fal:${ad.model}`,
    prompt_and_settings: `product=${ad.product.id}; variant=${ad.variant}; shot=${i + 1}; endpoint=${endpoint}; format=${FORMAT}${ad.variant === "B" && ad.model === "seedance" ? "; aspect_ratio=auto" : ""}; batch=${BATCH}; prompt="${prompt}"${note}`,
    input: ad.variant === "B" ? shot.photo : "none (text only)",
    output_file: status === "completed" ? path.relative(ROOT, out) : "",
    time_s: Math.round((Date.now() - started) / 100) / 10,
    status,
  });
  if (status === "completed") console.log(`  clip ${ad.key} shot ${i + 1} done (${Math.round((Date.now() - started) / 1000)} s)`);
});

// ---------- voice + assembly ----------
for (const a of ads) {
  const outAi = path.join(a.dir, "ad.mp4");
  const outClassic = path.join(a.dir, "classic.mp4");
  const needClassic = args.classic && a.variant === "B";
  if (existsSync(outAi) && (!needClassic || existsSync(outClassic))) {
    console.log(`  ${a.key}: ad already built, skipped`);
    continue;
  }
  if (a.clips.some((c) => !existsSync(c))) {
    console.log(`  ${a.key}: skipped, a clip failed (see the log; re-run to retry)`);
    continue;
  }
  try {
    const text = a.product.voiceover.fr;
    const voicePath = path.join(a.dir, "voice.mp3");
    let voiceMs = 0;
    if (!existsSync(voicePath)) {
      const t0 = Date.now();
      const v = MOCK ? { file: await mockVoice(), model: "mock" } : await synthesizeVoice({ text, language: "fr", service: a.service });
      voiceMs = Date.now() - t0;
      await writeFile(voicePath, v.file);
      await log({
        axis: 2,
        approach: `tts-fr-${a.service}`,
        model: TTS_MODELS[a.service],
        prompt_and_settings: `product=${a.product.id}; variant=${a.variant}; endpoint=${TTS_MODELS[a.service]}; chars=${text.length}; batch=${BATCH}; text="${text}"`,
        input: a.product.id,
        output_file: path.relative(ROOT, voicePath),
        time_s: Math.round(voiceMs / 100) / 10,
        status: "completed",
      });
    }
    const voiceLen = await duration(voicePath);
    const total = plan(a.clips.length).total;
    if (voiceLen > total + 0.3) console.log(`  WARNING ${a.key}: the voice-over is ${voiceLen.toFixed(1)} s but the ad is ${total} s, so it will be cut off. Shorten the text.`);

    const music = existsSync("assets/music/track.mp3") ? path.resolve("assets/music/track.mp3") : undefined;
    const captions = { hook: a.product.hook, cta: a.product.cta };
    const t1 = Date.now();
    await buildAiAd({ dir: a.dir, clips: a.clips, format: FORMAT, captions, audio: voicePath, music, out: outAi });
    await log({
      axis: 2,
      approach: `ad-assembly-${a.variant}`,
      model: "ffmpeg",
      prompt_and_settings: `product=${a.product.id}; variant=${a.variant}; format=${FORMAT}; shots=${a.clips.length}; voice=${a.service}; music=${music ? path.basename(music) : "none"}; batch=${BATCH}`,
      input: a.product.id,
      output_file: path.relative(ROOT, outAi),
      time_s: Math.round((Date.now() - t1) / 100) / 10,
      cost_usd: 0,
      status: "completed",
    });
    if (needClassic) {
      const images = a.product.shots.map((s) => s.photo);
      const t2 = Date.now();
      await buildClassicAd({ dir: a.dir, images, format: FORMAT, captions, audio: voicePath, music, out: outClassic });
      await log({
        axis: 8,
        approach: "classic-slideshow",
        model: "ffmpeg",
        prompt_and_settings: `product=${a.product.id}; format=${FORMAT}; shots=${images.length}; same voice and music as ad ${a.key}; batch=${BATCH}`,
        input: images.join(" | "),
        output_file: path.relative(ROOT, outClassic),
        time_s: Math.round((Date.now() - t2) / 100) / 10,
        cost_usd: 0,
        status: "completed",
      });
    }
    console.log(`  ${a.key}: ad built${needClassic ? " + classic" : ""}`);
  } catch (err) {
    console.log(`  FAILED ${a.key}: ${err.message}`);
    await log({ axis: 2, approach: `ad-assembly-${a.variant}`, model: "ffmpeg", prompt_and_settings: `product=${a.product.id}; batch=${BATCH}; error="${String(err.message).slice(0, 160)}"`, status: "failed" });
  }
}

// ---------- costs + summary ----------
if (!MOCK) {
  // fal posts charges a little after each job ends: try up to 4 times, a minute apart.
  for (let attempt = 1; attempt <= 4; attempt++) {
    console.log(`Reading costs from fal (attempt ${attempt} of 4)...`);
    await new Promise((r) => setTimeout(r, attempt === 1 ? 90_000 : 60_000));
    if ((await fillCosts(BATCH)) === 0) break;
    if (attempt === 4) console.log('Some costs are still blank. Run "npm run axis2 -- --fill-costs" later.');
  }
}
const ok = rows.filter((r) => r.status === "completed");
const failed = rows.filter((r) => r.status === "failed");
console.log(`\nBatch ${BATCH} finished: ${ok.length} log rows completed, ${failed.length} failed.`);
console.log(`Log: ${path.relative(ROOT, LOG)}   Outputs: ${path.relative(ROOT, OUT)}`);

// ====================== helpers ======================

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith("--")) continue;
    const key = argv[i].slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("--")) out[key] = true;
    else {
      out[key] = next;
      i++;
    }
  }
  return out;
}

function fail(msg) {
  console.error(`Error: ${msg}`);
  process.exit(1);
}

function validate(p) {
  const need = (cond, what) => {
    if (!cond) fail(`Product ${p.id ?? "?"}: ${what}`);
  };
  need(p.id && p.title, 'needs "id" and "title"');
  need(p.hook && p.cta, 'needs "hook" and "cta" (the on-screen lines). Write them or have them drafted; nothing is invented.');
  need(p.voiceover?.fr, 'needs "voiceover.fr" (the French voice-over line)');
  need(Array.isArray(p.shots) && p.shots.length >= 1 && p.shots.length <= 3, 'needs 1 to 3 "shots" (2 or 3 gives a 7 s ad)');
  p.shots.forEach((s, i) => {
    need(s.prompt, `shot ${i + 1} needs a "prompt"`);
    if (VARIANTS.includes("B")) need(s.photo && existsSync(s.photo), `shot ${i + 1} needs a "photo" that exists on disk (${s.photo ?? "missing"})`);
  });
}

/**
 * Expected USD per clip from fal's price list. Per-second models are exact. Seedance is priced
 * per million tokens, so its figure is an estimate (tokens = width x height x 24 fps x seconds / 1024
 * at 1280x720) that the real billing then confirms. Returns null when the price can't be read.
 */
async function clipPrice(model, variant) {
  if (!process.env.FAL_KEY) return null;
  const spec = FAL_VIDEO_MODELS[model];
  try {
    const endpoint = variant === "A" ? spec.text : spec.image;
    const res = await fetch(`https://api.fal.ai/v1/models/pricing?endpoint_id=${endpoint}`, { headers: { Authorization: `Key ${process.env.FAL_KEY}` } });
    const p = (await res.json()).prices?.[0];
    if (!p) return null;
    if (p.unit === "seconds") return p.unit_price * BILLED_SECONDS[model];
    if (p.unit === "1m tokens") return (p.unit_price * ((1280 * 720 * 24 * BILLED_SECONDS[model]) / 1024)) / 1_000_000;
    return null;
  } catch {
    return null;
  }
}

/** USD already logged for Axis 2 (cost cells that are filled in). */
async function spentBefore() {
  if (!existsSync(LOG)) return 0;
  const table = parseCsv(await readFile(LOG, "utf8"));
  const col = Object.fromEntries(table[0].map((h, i) => [h, i]));
  return table.slice(1).filter((r) => r[col.id]?.startsWith("A2-")).reduce((n, r) => n + (Number(r[col.cost_usd]) || 0), 0);
}

async function lastId() {
  if (!existsSync(LOG)) return 0;
  const text = await readFile(LOG, "utf8");
  return Math.max(0, ...[...text.matchAll(/"A2-(\d+)"/g)].map((m) => Number(m[1])));
}

async function pool(items, size, fn) {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (next < items.length) await fn(items[next++]);
    }),
  );
}

async function fal(url, init) {
  if (new URL(url).hostname !== QUEUE_HOST) throw new Error("Refusing to send the fal key to another host.");
  const res = await fetch(url, { ...init, headers: { Authorization: `Key ${process.env.FAL_KEY}`, "Content-Type": "application/json" } });
  if (res.ok) return res.json();
  const text = (await res.text().catch(() => "")).slice(0, 300);
  if (res.status === 401 || res.status === 403) throw new Error(`fal rejected the request (${res.status}): ${text}`);
  throw new Error(`fal error ${res.status}: ${text}`);
}

/** Submits to fal's queue and waits for the finished video's URL. */
async function generateClip(endpoint, body) {
  const job = await fal(`https://${QUEUE_HOST}/${endpoint}`, { method: "POST", body: JSON.stringify(body) });
  const deadline = Date.now() + 25 * 60_000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 8000));
    const st = await fal(`${job.response_url}/status`);
    if (st.status !== "COMPLETED") continue;
    if (st.error) throw new Error(String(st.error));
    const result = await fal(job.response_url);
    const url = result.video?.url;
    if (!url) throw new Error("fal finished without a video file.");
    return url;
  }
  throw new Error("Timed out after 25 minutes.");
}

async function dataUri(file) {
  const ext = path.extname(file).slice(1).toLowerCase();
  const mime = ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : "image/jpeg";
  return `data:${mime};base64,${(await readFile(file)).toString("base64")}`;
}

function run(cmd, argv) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, argv, { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    p.stdout.on("data", (d) => (out += d));
    p.on("error", reject);
    p.on("close", (code) => (code === 0 ? resolve(out) : reject(new Error(`${cmd} failed`))));
  });
}
async function duration(f) {
  return Number((await run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f])).trim());
}

/** Millions of tokens a Seedance clip bills: width x height x frames / 1024. */
async function mTokens(f) {
  const info = await run("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height,nb_frames", "-of", "csv=p=0", f]);
  const [w, h, frames] = info.trim().split(",").map(Number);
  return (w * h * frames) / 1024 / 1_000_000;
}

async function mockClip(shot, out) {
  const src = shot.photo && existsSync(shot.photo) ? ["-loop", "1", "-i", shot.photo] : ["-f", "lavfi", "-i", "testsrc=size=720x720:rate=30"];
  await run("ffmpeg", ["-y", ...src, "-t", "6", "-vf", "scale=720:720,format=yuv420p", "-c:v", "libx264", out]);
}
async function mockVoice() {
  const f = path.join(OUT, "mock-voice.mp3");
  await mkdir(OUT, { recursive: true });
  await run("ffmpeg", ["-y", "-f", "lavfi", "-i", "sine=frequency=220:duration=4", "-c:a", "libmp3lame", f]);
  return readFile(f);
}

// ---------- costs from fal's usage API ----------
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

/**
 * Fills blank cost cells for A2 rows. fal reports spend per model and time, not per
 * request, so the spend of a batch on one endpoint is shared out: clips equally (same
 * model, same length, same price), voices by number of characters. A batch that overlaps
 * another run on the same model in time would include that run's spend too.
 */
async function fillCosts(onlyBatch) {
  const table = parseCsv(await readFile(LOG, "utf8"));
  const col = Object.fromEntries(table[0].map((h, i) => [h, i]));
  const groups = new Map();
  for (const r of table.slice(1)) {
    const s = r[col.prompt_and_settings];
    const endpoint = /endpoint=([^;]+);/.exec(s)?.[1];
    const batch = /batch=(\d+)/.exec(s)?.[1];
    if (!endpoint || !batch || (onlyBatch && batch !== onlyBatch) || r[col.cost_usd] !== "" || r[col.status] !== "completed") continue;
    const k = `${batch}|${endpoint}`;
    if (!groups.has(k)) groups.set(k, { endpoint, rows: [] });
    groups.get(k).rows.push(r);
  }
  let pending = 0;
  for (const [k, g] of groups) {
    const starts = g.rows.map((r) => Date.parse(r[col.datetime_utc]));
    const ends = g.rows.map((r, i) => starts[i] + Number(r[col.time_s] || 0) * 1000);
    const billed = BILLED_AS[g.endpoint] ?? g.endpoint;
    const usage = await falUsage(billed, new Date(Math.min(...starts) - 60_000), new Date(Math.max(...ends) + 120_000));
    await new Promise((r) => setTimeout(r, 2000)); // stay under fal's rate limit on the usage API
    if (usage === null) {
      console.log(`  ${k}: no charge posted yet.`);
      pending++;
      continue;
    }
    const weight = (r) => Number(/chars=(\d+)/.exec(r[col.prompt_and_settings])?.[1] ?? 1);
    const sum = g.rows.reduce((a, r) => a + weight(r), 0);

    // Safety check: only share the spend out if fal billed exactly what these rows account for.
    // Otherwise the window holds other runs, clips that were billed but never logged (a stopped
    // batch), or charges that haven't all posted yet, and splitting it would put wrong costs in the log.
    const model = g.rows[0][col.model].replace("fal:", "");
    let expected = null;
    if (usage.unit === "seconds" && BILLED_SECONDS[model]) expected = g.rows.length * BILLED_SECONDS[model];
    else if (usage.unit === "1000 characters") expected = sum / 1000;
    else if (usage.unit === "1m tokens" && g.rows.every((r) => existsSync(r[col.output_file]))) {
      expected = 0;
      for (const r of g.rows) expected += await mTokens(r[col.output_file]);
    }
    if (expected !== null && Math.abs(usage.quantity - expected) > Math.max(0.001, expected * 0.02)) {
      console.log(
        `  ${k}: NOT FILLED. fal billed ${usage.quantity} ${usage.unit} ($${usage.cost}) but these ${g.rows.length} log row(s) account for ${expected}. ` +
          (usage.quantity < expected
            ? "Some charges may not have posted yet: try again in a few minutes."
            : "The window holds other spend (another run, or clips billed but never logged): check fal's usage page and fill by hand."),
      );
      pending++;
      continue;
    }
    if (expected === null) console.log(`  ${k}: (billing unit "${usage.unit}" can't be checked against the rows; shared as billed)`);
    for (const r of g.rows) {
      r[col.cost_usd] = String(Math.round(((usage.cost * weight(r)) / sum) * 10000) / 10000);
      if (billed !== g.endpoint) r[col.prompt_and_settings] += `; billed_as=${billed}`;
    }
    console.log(`  ${k}: $${usage.cost} (${usage.quantity} ${usage.unit}) shared over ${g.rows.length} row(s)`);
  }
  await writeFile(LOG, table.map((r) => r.map(csv).join(",")).join("\n") + "\n");
  return pending;
}
