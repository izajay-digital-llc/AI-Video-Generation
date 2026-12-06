// Axis 4 runner: finished ads adapted automatically to 3 formats and 2 languages.
// 10 Axis 2 ads (variant B, chosen before any rating: data/axis4/ads.json) x 9:16, 1:1, 16:9 x French, English.
//
//   npm run axis4 -- --lang fr                 French: reuses clips and voice files. Free.
//   npm run axis4 -- --lang en --budget 1      English: makes one new voice-over per ad (paid, a few cents).
//   npm run axis4 -- --fill-costs
//
// Adaptation method: the same clips are re-assembled in the new frame. Each clip is fitted whole (nothing
// cropped) over a blurred copy of itself; captions are re-rendered for the frame; music and timing stay.
// One line per voice-over and per variant in data/test-log.csv (A4-NNN). Existing outputs are skipped.

import { existsSync } from "node:fs";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { buildAiAd, plan } from "../src/lib/ads/assemble.ts";
import { falUsage } from "../src/lib/ads/cost.ts";
import { synthesizeVoice, TTS_MODELS } from "../src/lib/ads/tts.ts";
import { logger, parseArgs, readLog, run, writeLog } from "./lib/fal-run.mjs";

const args = parseArgs(process.argv.slice(2));
const ROOT = process.cwd();
const LOG = path.join(ROOT, "data", "test-log.csv");
const OUT = path.join(ROOT, "data", "axis4", "out");
const BATCH = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 12);
const FORMATS = ["9:16", "1:1", "16:9"];
const CTA = { fr: "Commandez maintenant.", en: "Order now." };
/** Expected USD per English voice-over (about 70 characters at the dearest of the three services). */
const VOICE_PRICE = 0.01;

if (args["fill-costs"]) {
  await fillCosts();
  process.exit(0);
}
const lang = args.lang;
if (!["fr", "en"].includes(lang)) fail("Use --lang fr or --lang en.");

const products = JSON.parse(await readFile("data/axis2/products.json", "utf8"));
const rows = await readLog(LOG);
const ads = JSON.parse(await readFile("data/axis4/ads.json", "utf8")).map((a) => {
  const p = products.find((x) => x.id === a.id);
  const src = path.join("data/axis2/out", `${a.id}-B`);
  const clips = p.shots.map((_, i) => path.resolve(src, `clip-${i + 1}.mp4`));
  for (const c of clips) if (!existsSync(c)) fail(`Missing clip ${c}`);
  // The same voice service as the original ad, named by its latest assembly row.
  const service = rows
    .filter((r) => r.approach === "ad-assembly-B" && r.status === "completed" && r.prompt_and_settings.startsWith(`product=${a.id};`))
    .map((r) => /voice=(\w+)/.exec(r.prompt_and_settings)?.[1])
    .filter(Boolean)
    .at(-1);
  if (!service) fail(`No voice service found in the log for ${a.id}-B`);
  const captions = { hook: lang === "fr" ? p.hook : a.hook_en, cta: CTA[lang] };
  return { id: a.id, src, clips, service, captions, voice: path.join(OUT, a.id, `voice-${lang}.mp3`) };
});

const todoVoices = lang === "en" ? ads.filter((a) => !existsSync(a.voice)) : [];
const before = rows.filter((r) => r.id.startsWith("A4-")).reduce((s, r) => s + (Number(r.cost_usd) || 0), 0);
const expected = todoVoices.length * VOICE_PRICE;
console.log(`Batch ${BATCH}: ${ads.length} ads x ${FORMATS.join(", ")} in ${lang}. ${todoVoices.length} voice-over(s) to buy, about $${expected.toFixed(2)}.`);
if (args["dry-run"]) process.exit(0);
if (todoVoices.length) {
  if (!(Number(args.budget) > 0)) fail("English voice-overs are paid: add --budget <USD> once approved.");
  if (before + expected > Number(args.budget)) fail(`This would take Axis 4 spend above $${args.budget}.`);
}

const log = await logger(LOG, 4);
const rel = (f) => path.relative(ROOT, f);
const music = existsSync("assets/music/track.mp3") ? path.resolve("assets/music/track.mp3") : undefined;
let failed = 0;
for (const a of ads) {
  await mkdir(path.join(OUT, a.id), { recursive: true });
  if (!existsSync(a.voice)) {
    const text = `${a.captions.hook} ${a.captions.cta}`;
    const t0 = Date.now();
    const datetime_utc = new Date().toISOString();
    if (lang === "fr") await copyFile(path.join(a.src, "voice.mp3"), a.voice);
    else {
      try {
        const v = await synthesizeVoice({ text, language: "en", service: a.service });
        await writeFile(a.voice, v.file);
        await log({ datetime_utc, approach: `tts-en-${a.service}`, model: TTS_MODELS[a.service], prompt_and_settings: `product=${a.id}; endpoint=${TTS_MODELS[a.service]}; chars=${text.length}; batch=${BATCH}; text="${text}"`, input: a.id, output_file: rel(a.voice), time_s: Math.round((Date.now() - t0) / 100) / 10, status: "completed" });
      } catch (err) {
        failed++;
        console.log(`  FAILED ${a.id} voice: ${err.message}`);
        await log({ datetime_utc, approach: `tts-en-${a.service}`, model: TTS_MODELS[a.service], prompt_and_settings: `product=${a.id}; batch=${BATCH}; error="${String(err.message).slice(0, 160)}"`, input: a.id, status: "failed" });
        continue;
      }
    }
  }
  const length = Number((await run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", a.voice])).trim());
  const { total } = plan(a.clips.length);
  const cut = length > total + 0.3;
  if (cut) console.log(`  WARNING ${a.id}: the ${lang} voice-over is ${length.toFixed(1)} s, the ad ${total} s: the end is cut off.`);
  for (const format of FORMATS) {
    const name = `${format.replace(":", "x")}-${lang}`;
    const out = path.join(OUT, a.id, `${name}.mp4`);
    if (existsSync(out)) continue;
    const dir = path.join(OUT, a.id, name);
    await mkdir(dir, { recursive: true });
    const t0 = Date.now();
    const datetime_utc = new Date().toISOString();
    let status = "completed";
    let note = "";
    try {
      await buildAiAd({ dir, clips: a.clips, format, captions: a.captions, audio: a.voice, music, out });
    } catch (err) {
      status = "failed";
      failed++;
      note = `; error="${String(err.message).slice(0, 160)}"`;
      console.log(`  FAILED ${a.id} ${name}: ${err.message}`);
    }
    await log({ datetime_utc, approach: `adapt-${format}-${lang}`, model: "ffmpeg", prompt_and_settings: `product=${a.id}; source=${a.id}-B; format=${format}; language=${lang}; voice=${a.service}; voice_seconds=${length.toFixed(2)}${cut ? "; voice_cut_off" : ""}; batch=${BATCH}${note}`, input: `${a.id}-B clips`, output_file: status === "completed" ? rel(out) : "", time_s: Math.round((Date.now() - t0) / 100) / 10, cost_usd: 0, status });
  }
  console.log(`  ${a.id} done`);
}
if (todoVoices.length) {
  for (let attempt = 1; attempt <= 4; attempt++) {
    console.log(`Reading costs from fal (attempt ${attempt} of 4)...`);
    await new Promise((r) => setTimeout(r, attempt === 1 ? 90_000 : 60_000));
    if ((await fillCosts(BATCH)) === 0) break;
  }
}
console.log(`Batch ${BATCH} finished, ${failed} failed. Outputs: ${rel(OUT)}`);

function fail(msg) {
  console.error(`Error: ${msg}`);
  process.exit(1);
}

/** Voice spend per service and batch, shared by characters and only if the billed quantity matches. */
async function fillCosts(onlyBatch) {
  const all = await readLog(LOG);
  const groups = new Map();
  for (const r of all) {
    const endpoint = /endpoint=([^;]+);/.exec(r.prompt_and_settings)?.[1];
    const batch = /batch=(\d+)/.exec(r.prompt_and_settings)?.[1];
    if (!r.id.startsWith("A4-") || !endpoint || !batch || (onlyBatch && batch !== onlyBatch) || r.cost_usd !== "" || r.status !== "completed") continue;
    const k = `${batch}|${endpoint}`;
    if (!groups.has(k)) groups.set(k, { endpoint, rows: [] });
    groups.get(k).rows.push(r);
  }
  let pending = 0;
  for (const [k, g] of groups) {
    const starts = g.rows.map((r) => Date.parse(r.datetime_utc));
    const usage = await falUsage(g.endpoint, new Date(Math.min(...starts) - 60_000), new Date(Math.max(...starts) + 180_000));
    await new Promise((r) => setTimeout(r, 2000));
    const chars = g.rows.map((r) => Number(/chars=(\d+)/.exec(r.prompt_and_settings)[1]));
    const sum = chars.reduce((a, b) => a + b, 0);
    if (!usage || (usage.unit === "1000 characters" && Math.abs(usage.quantity - sum / 1000) > Math.max(0.001, (sum / 1000) * 0.02))) {
      console.log(`  ${k}: ${usage ? `NOT FILLED, fal billed ${usage.quantity} ${usage.unit} for ${sum} characters` : "no charge posted yet"}.`);
      pending++;
      continue;
    }
    g.rows.forEach((r, i) => (r.cost_usd = String(Math.round(((usage.cost * chars[i]) / sum) * 1_000_000) / 1_000_000)));
    console.log(`  ${k}: $${usage.cost} shared over ${g.rows.length} row(s)`);
  }
  if (groups.size) await writeLog(LOG, all);
  return pending;
}
