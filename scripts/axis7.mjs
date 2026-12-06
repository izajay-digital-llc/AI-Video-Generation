// Axis 7 runner: one ad per product for a 50-product catalogue, in one automated batch.
// Pipeline: Axis 2 variant B (product photo -> two Seedance image-to-video clips, French voice, subtitles,
// music). Products P21 to P50 first get two AI-generated product images. Method: docs/axis7-plan.md.
//
//   npm run axis7 -- --dry-run
//   npm run axis7 -- --mock [--mock-fail 0.2]    whole batch with fake outputs, spends nothing
//   npm run axis7 -- --trial --budget 20         2 generic products, in a separate folder, not counted
//   npm run axis7 -- --budget 20                 the batch (run it again to resume after an interruption)
//   npm run axis7 -- --report [--trial|--mock]
//   npm run axis7 -- --fill-costs
//
// One log line per attempt in data/test-log.csv (A7-NNN). Each step gets up to 3 attempts. A request fal has
// accepted is waited for again, not sent again, unless fal ended it without a result.

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { buildAiAd } from "../src/lib/ads/assemble.ts";
import { synthesizeVoice, TTS_MODELS } from "../src/lib/ads/tts.ts";
import { FAL_VIDEO_MODELS } from "../src/lib/providers/fal-models.ts";
import { dataUri, download, logger, parseArgs, pool, readLog, run } from "./lib/fal-run.mjs";
import { budget, fail, failedBefore, fillAfterRun, fillCosts, queued, seconds, step } from "./lib/steps.mjs";

const args = parseArgs(process.argv.slice(2));
const ROOT = process.cwd();
const MOCK = !!args.mock;
const TRIAL = !!args.trial;
const OUT = path.join(ROOT, "data", "axis7", MOCK ? "out-mock" : TRIAL ? "trial" : "out");
const LOG = MOCK ? path.join(OUT, "test-log.mock.csv") : path.join(ROOT, "data", "test-log.csv");
const STATE = path.join(OUT, "batch.json");
const ATTEMPTS = 3;
const T2I = "fal-ai/nano-banana";
const EDIT = "fal-ai/nano-banana/edit";
const VOICE = "minimax";
const CLIP = FAL_VIDEO_MODELS.seedance.image;
const BILLED_AS = { [CLIP]: "fal-ai/bytedance/seedance/v1/pro/fast/image-to-video" };
/** Expected USD: listed image and voice prices; clips as billed in Axis 2. */
const PRICE = { image: 0.0398, clip: 0.107, voicePer1000: 0.1 };
/** Same wording as Axis 2. */
const MOTION =
  "Camera stays in place, with only a very slow, slight push-in. No rotation, no orbit, no change of viewpoint. The product does not move or turn. Soft studio lighting. No text, no new objects.";
/** The black and frozen picture rules of Axis 5. */
const CHECK = { minSeconds: 6, maxSeconds: 8, black: 0.1, frozen: 0.8 };
const SECTORS = [["Afro hair and beauty", 1, 8], ["Fashion and accessories", 9, 11], ["Home and decoration", 12, 13], ["Food and drinks", 14, 15], ["Tech and gadgets", 16, 18], ["Sport and wellness", 19, 20]];

if (args["fill-costs"]) {
  await fillCosts(LOG, 7, { billedAs: BILLED_AS });
  process.exit(0);
}

const own = JSON.parse(await readFile("data/axis2/products.json", "utf8")).map((p) => ({ ...p, source: "client", sector: SECTORS.find(([, a, b]) => Number(p.id.slice(1)) >= a && Number(p.id.slice(1)) <= b)[0] }));
const generic = JSON.parse(await readFile("data/axis7/products-generic.json", "utf8")).map((p) => ({ ...p, source: "generic" }));
const only = args.only?.split(",").map((s) => s.trim());
if (only && !MOCK && !TRIAL) fail("The real batch runs all 50 products. Use --only with --trial or --mock.");
const catalogue = [...own, ...generic].filter((p) => (only ? only.includes(p.id) : TRIAL ? ["P21", "P22"].includes(p.id) : true));
if (catalogue.length === 0) fail("No products to run.");
if (!only && !TRIAL && catalogue.length !== 50) fail(`The catalogue has ${catalogue.length} products, not 50.`);

const items = catalogue.map((p) => {
  const dir = path.join(OUT, p.id);
  const made = p.source === "generic";
  // Generated images belong to this run's folder, so the trial's images are not reused by the batch.
  const photos = p.shots.map((s, i) => (made ? path.join(dir, `photo-${i + 1}.png`) : s.photo));
  if (!made) for (const f of photos) if (!existsSync(f)) fail(`${p.id}: missing photo ${f}.`);
  return { p, dir, made, photos, text: p.voiceover.fr, clips: p.shots.map((_, i) => path.join(dir, `clip-${i + 1}.mp4`)), voice: path.join(dir, "voice.mp3"), ad: path.join(dir, "ad.mp4"), checked: path.join(dir, "check.json") };
});

if (args.report) {
  await report();
  process.exit(0);
}

const missing = (files) => files.filter((f) => !existsSync(f)).length;
const todo = {
  images: items.filter((a) => a.made).reduce((n, a) => n + missing(a.photos), 0),
  clips: items.reduce((n, a) => n + missing(a.clips), 0),
  voices: items.reduce((n, a) => n + missing([a.voice]), 0),
  ads: items.reduce((n, a) => n + missing([a.ad]), 0),
};
const expected = todo.images * PRICE.image + todo.clips * PRICE.clip + items.filter((a) => !existsSync(a.voice)).reduce((n, a) => n + (a.text.length / 1000) * PRICE.voicePer1000, 0);
const before = (await readLog(LOG)).filter((r) => r.id.startsWith("A7-")).reduce((n, r) => n + (Number(r.cost_usd) || 0), 0);

const state = existsSync(STATE) ? JSON.parse(await readFile(STATE, "utf8")) : { batch: new Date().toISOString().replace(/[-:T]/g, "").slice(0, 12), runs: [] };
console.log(`Batch ${state.batch}${state.runs.length ? ` (resuming, run ${state.runs.length + 1})` : ""}${MOCK ? " (MOCK: nothing is generated or spent)" : TRIAL ? " (TRIAL: not part of the 50-product result)" : ""}`);
console.log(`${items.length} product(s): ${todo.images} product images, ${todo.clips} clips, ${todo.voices} voice files, ${todo.ads} ads to make. Up to ${ATTEMPTS} attempts per step.`);
if (!MOCK) console.log(`Expected cost: about $${expected.toFixed(2)} before retries. Already logged for Axis 7: $${before.toFixed(2)}.`);
if (args["dry-run"]) {
  for (const a of items) console.log(`  ${a.p.id} ${a.p.sector} | ${a.p.title} | ${a.made ? "images generated" : a.photos.join(", ")}`);
  process.exit(0);
}
const LIMIT = Number(args.budget);
if (!MOCK && !(LIMIT > 0)) fail("A real run needs --budget <USD>, the Axis 7 spend that must not be passed.");
if (!MOCK && before + expected > LIMIT) fail(`This could take Axis 7 spend to about $${(before + expected).toFixed(2)}, above $${LIMIT}.`);
if (!MOCK && !process.env.FAL_KEY) fail("FAL_KEY is not set.");

await mkdir(OUT, { recursive: true });
const thisRun = { started_utc: new Date().toISOString() };
state.runs.push(thisRun);
const saveState = () => writeFile(STATE, JSON.stringify(state, null, 2) + "\n");
await saveState();

const log = await logger(LOG, 7);
/** This batch's earlier attempts, which count towards the limit when a stopped batch is resumed. */
const earlier = (await readLog(LOG)).filter((r) => r.id.startsWith("A7-") && r.prompt_and_settings.includes(`batch=${state.batch}`));
const used = (a, approach, ...marks) => failedBefore(earlier, approach, `product=${a.p.id}`, ...marks);
const spend = budget(MOCK ? Infinity : LIMIT, before);
const music = existsSync("assets/music/track.mp3") ? path.resolve("assets/music/track.mp3") : undefined;
const rel = (f) => path.relative(ROOT, path.resolve(f));
const common = { log, batch: state.batch, attempts: ATTEMPTS, wait: MOCK ? 0 : 5000 };
const tag = (a) => `product=${a.p.id}; sector=${a.p.sector}; source=${a.p.source}${TRIAL ? "; trial=yes" : ""}`;
const mockFail = () => {
  if (Math.random() < Number(args["mock-fail"] ?? 0)) throw new Error("simulated failure");
};

await pool(items, Number(args.concurrency ?? 4), async (a) => {
  await mkdir(a.dir, { recursive: true });
  try {
    await make(a);
  } catch (err) {
    // A fault in one product never stops the batch.
    console.log(`  ${a.p.id}: stopped by an unexpected error: ${err.message}`);
    await log({ approach: "batch-error", model: "runner", prompt_and_settings: `${tag(a)}; batch=${state.batch}; error="${String(err.message).slice(0, 200)}"`, input: a.p.id, cost_usd: 0, status: "failed" });
  }
});

thisRun.finished_utc = new Date().toISOString();
await saveState();
if (!MOCK && !args["no-fill"] && (await readLog(LOG)).some((r) => r.prompt_and_settings.includes(`batch=${state.batch}`) && r.cost_usd === "" && r.status === "completed")) await fillAfterRun(LOG, 7, { onlyBatch: state.batch, billedAs: BILLED_AS });
await report();

async function make(a) {
  if (a.made) {
    for (const [i, out] of a.photos.entries()) {
      const endpoint = i === 0 ? T2I : EDIT;
      const prompt = a.p.image_prompts[i];
      const ok = await step({
        ...common,
        approach: `product-image-${i + 1}`,
        used: used(a, `product-image-${i + 1}`),
        model: endpoint,
        settings: `${tag(a)}; endpoint=${endpoint}; aspect_ratio=1:1; prompt="${prompt}"`,
        input: i === 0 ? "none (text only)" : rel(a.photos[0]),
        out,
        free: MOCK,
        label: `${a.p.id} product image ${i + 1}`,
        job: async () => {
          if (MOCK) {
            mockFail();
            return run("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=512x512", "-frames:v", "1", out]);
          }
          const body = async () => ({ prompt, ...(i > 0 && { image_urls: [await dataUri(a.photos[0])] }), aspect_ratio: "1:1", num_images: 1, output_format: "png" });
          const { result, done } = await queued(endpoint, body, out, () => spend(PRICE.image));
          if (!result.images?.[0]?.url) throw new Error("No image returned.");
          await download(result.images[0].url, out);
          await done();
        },
      });
      if (!ok) return;
    }
  }
  const clips = [];
  for (const [i, out] of a.clips.entries()) {
    const prompt = `${a.p.shots[i].prompt.trim()} ${MOTION}`;
    clips.push(
      await step({
        ...common,
        approach: "B-image-to-video",
        used: used(a, "B-image-to-video", `shot=${i + 1}`),
        model: "fal:seedance",
        settings: `${tag(a)}; shot=${i + 1}; endpoint=${CLIP}; resolution=720p; duration=5; aspect_ratio=auto; prompt="${prompt}"`,
        input: rel(a.photos[i]),
        out,
        free: MOCK,
        label: `${a.p.id} clip ${i + 1}`,
        job: async () => {
          if (MOCK) {
            mockFail();
            return run("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=480x480:rate=24:duration=5", "-pix_fmt", "yuv420p", out]);
          }
          const body = async () => ({ ...FAL_VIDEO_MODELS.seedance.payload({ prompt, aspectRatio: "9:16", imageUrl: await dataUri(a.photos[i]) }), aspect_ratio: "auto" });
          const { result, done } = await queued(CLIP, body, out, () => spend(PRICE.clip));
          if (!result.video?.url) throw new Error("fal finished without a video file.");
          await download(result.video.url, out);
          await done();
        },
      }),
    );
  }
  const voice = await step({
    ...common,
    approach: `tts-fr-${VOICE}`,
    used: used(a, `tts-fr-${VOICE}`),
    model: TTS_MODELS[VOICE],
    settings: `${tag(a)}; endpoint=${TTS_MODELS[VOICE]}; chars=${a.text.length}; text="${a.text}"`,
    input: a.p.id,
    out: a.voice,
    free: MOCK,
    label: `${a.p.id} voice`,
    job: async () => {
      if (MOCK) {
        mockFail();
        return run("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=300:duration=4", a.voice]);
      }
      spend((a.text.length / 1000) * PRICE.voicePer1000);
      await writeFile(a.voice, (await synthesizeVoice({ text: a.text, language: "fr", service: VOICE })).file);
    },
  });
  if (!voice || clips.includes(false)) return console.log(`  ${a.p.id}: no ad, a step failed.`);
  const length = await seconds(a.voice);
  const built = await step({
    ...common,
    approach: "ad-assembly-batch",
    used: used(a, "ad-assembly-batch"),
    model: "ffmpeg",
    settings: `${tag(a)}; format=9:16; shots=${a.clips.length}; voice=${VOICE}; voice_seconds=${length.toFixed(2)}${length > 7.3 ? "; voice_cut_off" : ""}; music=${music ? path.basename(music) : "none"}`,
    input: a.p.id,
    out: a.ad,
    free: true,
    label: `${a.p.id} ad`,
    // Built under another name first, so a half-written file is never taken for a finished ad.
    job: async () => {
      const part = path.join(a.dir, "ad.part.mp4");
      await buildAiAd({ dir: a.dir, clips: a.clips.map((c) => path.resolve(c)), format: "9:16", captions: { hook: a.p.hook, cta: a.p.cta }, audio: path.resolve(a.voice), music, out: part });
      await run("mv", [part, a.ad]);
    },
  });
  if (built) await check(a);
}

/** Success rule of the plan: plays, 6 to 8 s, has sound, passes the black and frozen picture rules. */
async function check(a) {
  if (existsSync(a.checked)) return;
  const problems = [];
  const result = {};
  try {
    result.seconds = await seconds(a.ad);
    if (result.seconds < CHECK.minSeconds || result.seconds > CHECK.maxSeconds) problems.push("length");
    if (!(await run("ffprobe", ["-v", "error", "-select_streams", "a", "-show_entries", "stream=codec_type", "-of", "csv=p=0", a.ad])).trim()) problems.push("no-sound");
    const text = await detect(a.ad);
    const sum = (re) => [...text.matchAll(re)].reduce((s, m) => s + Number(m[1]), 0);
    result.black = Math.min(1, sum(/black_duration:([\d.]+)/g) / result.seconds);
    let frozen = sum(/freeze_duration: ([\d.]+)/g);
    const starts = [...text.matchAll(/freeze_start: ([\d.]+)/g)];
    if (starts.length > [...text.matchAll(/freeze_end/g)].length) frozen += result.seconds - Number(starts.at(-1)[1]);
    result.frozen = Math.min(1, frozen / result.seconds);
    if (result.black > CHECK.black) problems.push("black");
    if (result.frozen > CHECK.frozen) problems.push("frozen");
  } catch (err) {
    problems.push("unreadable");
  }
  await writeFile(a.checked, JSON.stringify({ ...result, problems }) + "\n");
  await log({ approach: "batch-check", model: "ffmpeg", prompt_and_settings: `${tag(a)}; batch=${state.batch}; result=${JSON.stringify(result)}${problems.length ? `; error="${problems.join(" ")}"` : ""}`, input: rel(a.ad), output_file: rel(a.ad), cost_usd: 0, status: problems.length ? "failed" : "completed" });
  if (problems.length) console.log(`  ${a.p.id}: ad fails the check (${problems.join(", ")})`);
}

function detect(file) {
  return new Promise((resolve, reject) => {
    const p = spawn("ffmpeg", ["-nostats", "-i", file, "-vf", "blackdetect=d=0.1:pix_th=0.10,freezedetect=n=0.001:d=0.5", "-an", "-f", "null", "-"], { stdio: ["ignore", "ignore", "pipe"] });
    let err = "";
    p.stderr.on("data", (d) => (err += d));
    p.on("error", reject);
    p.on("close", (code) => (code === 0 ? resolve(err) : reject(new Error("ffmpeg could not read the ad"))));
  });
}

/** Figures for the results table, read from the log and the check files. */
async function report() {
  if (!existsSync(STATE)) return console.log("Nothing has been run yet.");
  const { batch, runs } = JSON.parse(await readFile(STATE, "utf8"));
  const rows = (await readLog(LOG)).filter((r) => r.id.startsWith("A7-") && r.prompt_and_settings.includes(`batch=${batch}`));
  const results = [];
  for (const a of items) {
    const mine = rows.filter((r) => r.prompt_and_settings.startsWith(`product=${a.p.id};`));
    const ok = existsSync(a.checked) && JSON.parse(await readFile(a.checked, "utf8")).problems.length === 0;
    results.push({ ...a.p, ok, clean: ok && mine.every((r) => r.status === "completed"), cost: mine.reduce((n, r) => n + (Number(r.cost_usd) || 0), 0) });
  }
  const share = (list, key) => `${list.filter((r) => r[key]).length}/${list.length} (${list.length ? Math.round((100 * list.filter((r) => r[key]).length) / list.length) : 0}%)`;
  console.log(`\nBatch ${batch}: ${runs.length} run(s)${runs.length > 1 ? " (it was resumed)" : ""}`);
  console.log(`  Success without any failed attempt: ${share(results, "clean")}`);
  console.log(`  Success after automatic retries:    ${share(results, "ok")}`);
  for (const [name] of SECTORS) {
    const s = results.filter((r) => r.sector === name);
    if (s.length) console.log(`    ${name}: ${share(s, "ok")}`);
  }
  for (const source of ["client", "generic"]) {
    const s = results.filter((r) => r.source === source);
    if (s.length) console.log(`    ${source} products: ${share(s, "ok")}`);
  }
  const failures = {};
  for (const r of rows.filter((r) => r.status === "failed")) failures[r.approach] = (failures[r.approach] ?? 0) + 1;
  console.log(`  Failed attempts by step: ${Object.keys(failures).length ? JSON.stringify(failures) : "none"}`);
  const blank = rows.filter((r) => r.cost_usd === "").length;
  const total = results.reduce((n, r) => n + r.cost, 0);
  const good = results.filter((r) => r.ok).length;
  console.log(`  Cost logged: $${total.toFixed(2)}${good ? `, $${(total / good).toFixed(3)} per successful ad` : ""}${blank ? ` (${blank} rows still without a cost)` : ""}`);
  const spent = runs.reduce((n, r) => n + (r.finished_utc ? Date.parse(r.finished_utc) - Date.parse(r.started_utc) : 0), 0);
  console.log(`  Running time of completed runs: ${(spent / 60_000).toFixed(1)} min`);
}
