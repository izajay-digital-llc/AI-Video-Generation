// Axis 6 runner: AI presenters. 10 products x 3 avatar services, all through the Client's fal.ai key.
// Each product gets one AI-generated presenter image and one French voice file, used by all three services.
// Method: docs/axis6-plan.md.
//
//   npm run axis6 -- --dry-run
//   npm run axis6 -- --mock                      whole pipeline with fake outputs, spends nothing
//   npm run axis6 -- --only P01 --budget 20      first step: one product on all three services
//   npm run axis6 -- --budget 20                 all (existing files are skipped)
//   npm run axis6 -- --remake P07 --reason "shows a real logo"     only before that product has any video
//   npm run axis6 -- --only P01 --budget 20 --after-fix "what was fixed"    new attempts after a runner fault
//   npm run axis6 -- --fill-costs
//
// One log line per attempt in data/test-log.csv (A6-NNN). A technical failure is retried once.

import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { synthesizeVoice, TTS_MODELS } from "../src/lib/ads/tts.ts";
import { dataUri, download, falUpload, logger, parseArgs, pool, readLog, run, writeLog } from "./lib/fal-run.mjs";
import { budget, fail, failedBefore, fillAfterRun, fillCosts, queued, seconds, step } from "./lib/steps.mjs";

const args = parseArgs(process.argv.slice(2));
const ROOT = process.cwd();
const MOCK = !!args.mock;
const OUT = path.join(ROOT, "data", "axis6", MOCK ? "out-mock" : "out");
const LOG = MOCK ? path.join(OUT, "test-log.mock.csv") : path.join(ROOT, "data", "test-log.csv");
const BATCH = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 12);
const IMAGE = "fal-ai/nano-banana/edit";
const VOICE = "minimax";
const ATTEMPTS = 2;
/** Listed prices on fal, 3 December 2026. */
const PRICE = { image: 0.0398, voicePer1000: 0.1 };
const SERVICES = {
  // Fabric only takes links, so its two files are first put in the Client's fal storage.
  fabric: { endpoint: "veed/fabric-1.0", perSecond: 0.15, settings: { resolution: "720p" }, upload: true },
  kling: { endpoint: "fal-ai/kling-video/ai-avatar/v2/standard", perSecond: 0.0562, settings: {} },
  heygen: { endpoint: "heygen/avatar-6/turbo/image-to-video", perSecond: 0.05, settings: { resolution: "1080p" } },
};

/**
 * Fabric lists $0.08 per billed second and $0.15 per second at 720p, so one second of 720p video is billed as
 * 1.875 units, rounded up for each video. Checked against fal's usage figures on 3 December 2026.
 */
const BILLED_UNITS = { "veed/fabric-1.0": async (r) => Math.ceil((await seconds(r.output_file)) * (0.15 / 0.08)) };

if (args["fill-costs"]) {
  await fillCosts(LOG, 6, { billedUnits: BILLED_UNITS });
  process.exit(0);
}

const catalogue = JSON.parse(await readFile("data/axis2/products.json", "utf8"));
const presenters = JSON.parse(await readFile("data/axis6/presenters.json", "utf8"));
const only = args.only?.split(",").map((s) => s.trim());
const services = (args.services?.split(",") ?? Object.keys(SERVICES)).map((s) => s.trim());
for (const s of services) if (!SERVICES[s]) fail(`Unknown service "${s}". Known: ${Object.keys(SERVICES).join(", ")}`);
const items = presenters
  .filter((x) => !only || only.includes(x.id))
  .map(({ id, person, action }) => {
    const p = catalogue.find((c) => c.id === id) ?? fail(`No product ${id}.`);
    const reference = p.shots[0].photo;
    if (!existsSync(reference)) fail(`Missing photo ${reference}.`);
    const dir = path.join(OUT, id);
    return {
      id,
      dir,
      reference,
      text: p.voiceover.fr,
      portrait: path.join(dir, "presenter.png"),
      voice: path.join(dir, "voice.mp3"),
      prompt: `Photorealistic vertical 9:16 photograph of a fictional adult presenter: ${person}, ${action}. Keep the product exactly as in the reference image. The presenter faces the camera, face clearly visible, head, shoulders and hands in frame, mouth closed, friendly expression, plain light studio background, soft light. No text, no logo.`,
    };
  });
if (items.length === 0) fail("No products to run.");

if (args.remake) await remake(args.remake, args.reason);

const videoFile = (a, s) => path.join(a.dir, `${s}.mp4`);
/** About 14 characters of French speech per second; the real length is used once the voice file exists. */
const speechSeconds = async (a) => (existsSync(a.voice) ? seconds(a.voice) : a.text.length / 14);
let expected = 0;
let todoVideos = 0;
for (const a of items) {
  if (!existsSync(a.portrait)) expected += PRICE.image;
  if (!existsSync(a.voice)) expected += (a.text.length / 1000) * PRICE.voicePer1000;
  const length = Math.ceil(await speechSeconds(a));
  for (const s of services)
    if (!existsSync(videoFile(a, s))) {
      todoVideos++;
      expected += length * SERVICES[s].perSecond;
    }
}
const before = (await readLog(LOG)).filter((r) => r.id.startsWith("A6-")).reduce((n, r) => n + (Number(r.cost_usd) || 0), 0);
console.log(`Batch ${BATCH}${MOCK ? " (MOCK: nothing is generated or spent)" : ""}`);
console.log(`${items.length} product(s) x ${services.join(", ")}: ${items.filter((a) => !existsSync(a.portrait)).length} presenter image(s), ${items.filter((a) => !existsSync(a.voice)).length} voice file(s), ${todoVideos} video(s) to make.`);
if (!MOCK) console.log(`Expected cost: about $${expected.toFixed(2)} before retries. Already logged for Axis 6: $${before.toFixed(2)}.`);
if (args["dry-run"]) {
  for (const a of items) console.log(`  ${a.id}: ${a.reference} | "${a.text}"\n      ${a.prompt}`);
  process.exit(0);
}
const LIMIT = Number(args.budget);
if (!MOCK && !(LIMIT > 0)) fail("A real run needs --budget <USD>, the Axis 6 spend that must not be passed.");
if (!MOCK && before + expected > LIMIT) fail(`This could take Axis 6 spend to about $${(before + expected).toFixed(2)}, above $${LIMIT}.`);
if (!MOCK && !process.env.FAL_KEY) fail("FAL_KEY is not set.");

const log = await logger(LOG, 6);
const earlier = (await readLog(LOG)).filter((r) => r.id.startsWith("A6-"));
if (args["after-fix"] === true) fail('--after-fix needs a short description of what was fixed.');
const fix = args["after-fix"] ? `; after_fix="${args["after-fix"].replace(/["\n;]/g, " ")}"` : "";
const used = (a, approach) => (fix ? 0 : failedBefore(earlier, approach, `product=${a.id}`));
const spend = budget(MOCK ? Infinity : LIMIT, before);
const audioUri = async (f) => `data:audio/mpeg;base64,${(await readFile(f)).toString("base64")}`;
const common = { log, batch: BATCH, attempts: ATTEMPTS, wait: MOCK ? 0 : 5000, free: MOCK };
let failed = 0;
const count = (ok) => ok || failed++;

await pool(items, Number(args.concurrency ?? 3), async (a) => {
  await mkdir(a.dir, { recursive: true });
  const portrait = await step({
    ...common,
    approach: "presenter-image",
    used: used(a, "presenter-image"),
    model: IMAGE,
    settings: `product=${a.id}; endpoint=${IMAGE}; aspect_ratio=9:16; prompt="${a.prompt}"${fix}`,
    input: a.reference,
    out: a.portrait,
    label: `${a.id} presenter image`,
    job: async () => {
      if (MOCK) return run("ffmpeg", ["-v", "error", "-y", "-i", a.reference, "-vf", "scale=720:1280:force_original_aspect_ratio=decrease,pad=720:1280:(ow-iw)/2:(oh-ih)/2", "-frames:v", "1", a.portrait]);
      const { result, done } = await queued(IMAGE, async () => ({ prompt: a.prompt, image_urls: [await dataUri(a.reference)], aspect_ratio: "9:16", num_images: 1, output_format: "png" }), a.portrait, () => spend(PRICE.image));
      if (!result.images?.[0]?.url) throw new Error("No image returned.");
      await download(result.images[0].url, a.portrait);
      await done();
    },
  });
  const voice = await step({
    ...common,
    approach: `tts-fr-${VOICE}`,
    used: used(a, `tts-fr-${VOICE}`),
    model: TTS_MODELS[VOICE],
    settings: `product=${a.id}; endpoint=${TTS_MODELS[VOICE]}; chars=${a.text.length}; text="${a.text}"${fix}`,
    input: a.id,
    out: a.voice,
    label: `${a.id} voice`,
    job: async () => {
      if (MOCK) return run("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=300:duration=4", a.voice]);
      spend((a.text.length / 1000) * PRICE.voicePer1000);
      await writeFile(a.voice, (await synthesizeVoice({ text: a.text, language: "fr", service: VOICE })).file);
    },
  });
  count(portrait);
  count(voice);
  if (!portrait || !voice) return console.log(`  ${a.id}: videos skipped, the presenter image or voice is missing.`);
  const length = await seconds(a.voice);
  for (const s of services) {
    const { endpoint, perSecond, settings, upload } = SERVICES[s];
    const out = videoFile(a, s);
    count(
      await step({
        ...common,
        approach: `avatar-${s}`,
        used: used(a, `avatar-${s}`),
        model: endpoint,
        settings: `product=${a.id}; service=${s}; endpoint=${endpoint}; settings=${JSON.stringify(settings)}; audio_seconds=${length.toFixed(2)}${upload ? "; files=fal_storage_link" : ""}${fix}`,
        input: `${path.relative(ROOT, a.portrait)} | ${path.relative(ROOT, a.voice)}`,
        out,
        label: `${a.id} ${s} video`,
        job: async () => {
          if (MOCK) return run("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", `testsrc2=size=360x640:rate=25:duration=${length}`, "-i", a.voice, "-shortest", "-pix_fmt", "yuv420p", out]);
          const { result, done } = await queued(endpoint, async () => ({ image_url: upload ? await falUpload(a.portrait, "image/png") : await dataUri(a.portrait), audio_url: upload ? await falUpload(a.voice, "audio/mpeg") : await audioUri(a.voice), ...settings }), out, () => spend(Math.ceil(length) * perSecond));
          if (!result.video?.url) throw new Error("fal finished without a video file.");
          await download(result.video.url, out);
          await done();
        },
      }),
    );
  }
});

if (!MOCK && !args["no-fill"] && (await readLog(LOG)).some((r) => r.prompt_and_settings.includes(`batch=${BATCH}`))) await fillAfterRun(LOG, 6, { onlyBatch: BATCH, billedUnits: BILLED_UNITS });
console.log(`\nBatch ${BATCH} finished, ${failed} step(s) without a result. Outputs: ${path.relative(ROOT, OUT)}`);

/** Sets a presenter image aside (kept and noted in the log) so the next run makes a new one. */
async function remake(id, reason) {
  const a = items.find((x) => x.id === id) ?? fail(`--remake: ${id} is not in this run.`);
  if (typeof reason !== "string") fail('--remake needs --reason "...". The plan allows it only for a real brand or logo, or someone who looks under 18.');
  if (!existsSync(a.portrait)) fail(`${id} has no presenter image to remake.`);
  if (Object.keys(SERVICES).some((s) => existsSync(path.join(a.dir, `${s}.mp4`)))) fail(`${id} already has a video made from this image, so it can't be replaced.`);
  const n = (await readdir(a.dir)).filter((f) => f.startsWith("presenter-rejected")).length + 1;
  const kept = path.join(a.dir, `presenter-rejected-${n}.png`);
  if (args["dry-run"]) return console.log(`Would move ${id}'s presenter image to ${path.basename(kept)}.`);
  await rename(a.portrait, kept);
  const rows = await readLog(LOG);
  const row = rows.filter((r) => r.approach === "presenter-image" && r.status === "completed" && r.prompt_and_settings.startsWith(`product=${id};`)).at(-1);
  if (row) {
    row.prompt_and_settings += `; REJECTED="${reason.replace(/"/g, "'")}"`;
    row.output_file = path.relative(ROOT, kept);
    await writeLog(LOG, rows);
  }
}
