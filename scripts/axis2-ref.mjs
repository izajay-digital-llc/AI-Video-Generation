// Axis 8 survey ads, the approved recipe:
//   AI ad      = 3 reference-to-video shots (product photos as reference) + French voice (MiniMax, 1.12x)
//   classic ad = photo slideshow + French voice (ElevenLabs)
// Both share the music track and the subtitles. Every generation is logged in data/test-log.csv.
// Clips and voices already on disk are never paid for twice. Spends fal credit; --dry-run spends nothing.
//   node --conditions=react-server --env-file=.env.local scripts/axis2-ref.mjs --only P07,P10,P20
import { readFile, writeFile, mkdir, appendFile, rename } from "node:fs/promises";
import { existsSync } from "node:fs";
import { spawn } from "node:child_process";
import path from "node:path";
import { buildAiAd, buildClassicAd } from "../src/lib/ads/assemble.ts";
import { synthesizeVoice, TTS_MODELS } from "../src/lib/ads/tts.ts";
import { falUsage } from "../src/lib/ads/cost.ts";

const ENDPOINT = "fal-ai/bytedance/seedance/v1/lite/reference-to-video";
// fal redirects the deprecated Seedance Lite endpoint here; usage is billed under this id.
const BILLING_ENDPOINT = "fal-ai/xai/reference-to-video";
const BILLED_PER_CLIP = 4.28; // billed seconds for one completed 3 s clip, seen on P01
const HOST = "queue.fal.run";
const SECONDS = 3;
const AI_VOICE = { service: "minimax", speed: 1.12 };
const CLASSIC_VOICE = { service: "elevenlabs" };
const HEADER = ["id", "datetime_utc", "axis", "approach", "model", "prompt_and_settings", "input", "output_file", "time_s", "cost_usd", "status", "score"];
const ROOT = process.cwd();
const LOG = path.join(ROOT, "data", "test-log.csv");
const MUSIC = path.join(ROOT, "assets/music/track.mp3");
const argv = process.argv.slice(2);
const only = argv.includes("--only") ? argv[argv.indexOf("--only") + 1].split(",") : null;
const DRY = argv.includes("--dry-run");

const all = JSON.parse(await readFile(path.join(ROOT, "data/axis2/products.json"), "utf8"));
const products = all.filter((p) => p.reference_shots && (!only || only.includes(p.id)));
if (!products.length) throw new Error('No matching product with "reference_shots" in data/axis2/products.json');
for (const p of products) console.log(`${p.id}: ${p.reference_shots.length} shots of ${SECONDS} s, script "${p.voiceover.fr}"`);
if (DRY) process.exit(0);
if (!process.env.FAL_KEY) throw new Error("FAL_KEY is not set (use node --env-file=.env.local).");

let counter = Math.max(0, ...[...(await readFile(LOG, "utf8")).matchAll(/"A2-(\d+)"/g)].map((m) => Number(m[1])));
const batch = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 12);
const windowStart = new Date(Date.now() - 30_000);
const clipRows = [];
const voiceRows = [];

for (const p of products) {
  const dir = path.join(ROOT, "data/axis2/out", `${p.id}-R`);
  await mkdir(dir, { recursive: true });
  const clips = p.reference_shots.map((_, i) => path.join(dir, `clip-${i + 1}.mp4`));
  const images = await Promise.all(p.reference_photos.map(dataUri));
  await Promise.all(
    p.reference_shots.map(async (prompt, i) => {
      if (existsSync(clips[i])) return;
      const row = await timed(async () => {
        const url = await generate({ prompt, reference_image_urls: images, duration: String(SECONDS), resolution: "720p", aspect_ratio: "9:16", camera_fixed: false });
        await writeFile(clips[i], Buffer.from(await (await fetch(url)).arrayBuffer()));
      });
      clipRows.push(
        await log({
          ...row,
          axis: 2,
          approach: "B-reference-to-video",
          model: "fal:seedance-lite-ref",
          prompt_and_settings: `product=${p.id}; shot=${i + 1}; endpoint=${ENDPOINT} (redirected by fal to ${BILLING_ENDPOINT}); ${SECONDS}s 720p 9:16; batch=${batch}; prompt="${prompt}"${row.note}`,
          input: p.reference_photos.join(" | "),
          output_file: row.status === "completed" ? path.relative(ROOT, clips[i]) : "",
        }),
      );
      console.log(`  ${p.id} shot ${i + 1}: ${row.status}${row.note}`);
    }),
  );

  const voice = async (v, axis, name) => {
    const file = path.join(dir, name);
    if (existsSync(file)) return file;
    const text = p.voiceover.fr;
    const row = await timed(async () => writeFile(file, (await synthesizeVoice({ text, language: "fr", ...v })).file));
    voiceRows.push({
      ...(await log({
        ...row,
        axis,
        approach: `tts-fr-${v.service}`,
        model: TTS_MODELS[v.service],
        prompt_and_settings: `product=${p.id}; chars=${text.length}; speed=${v.speed ?? 1}; batch=${batch}; text="${text}"${row.note}`,
        input: p.id,
        output_file: row.status === "completed" ? path.relative(ROOT, file) : "",
      })),
      chars: text.length,
    });
    if (row.status !== "completed") throw new Error(`${p.id}: voice failed${row.note}`);
    const length = await duration(file);
    console.log(`  ${p.id} ${v.service} voice: ${length.toFixed(2)} s${length > 6.9 ? "  WARNING: longer than the 7 s ad" : ""}`);
    return file;
  };
  const aiVoice = await voice(AI_VOICE, 2, "voice-minimax-fast.mp3");
  const classicVoice = await voice(CLASSIC_VOICE, 8, "voice.mp3");
  const captions = { hook: p.hook, cta: p.cta };

  const classic = path.join(dir, "classic.mp4");
  if (!existsSync(classic)) {
    const photos = p.shots.map((s) => path.join(ROOT, s.photo));
    const row = await timed(() => buildClassicAd({ dir, images: photos, format: "9:16", captions, audio: classicVoice, music: MUSIC, out: classic }));
    await log({ ...row, axis: 8, approach: "classic-slideshow", model: "ffmpeg", prompt_and_settings: `product=${p.id}; shots=${photos.length}; voice=elevenlabs; music=track.mp3; batch=${batch}${row.note}`, input: p.shots.map((s) => s.photo).join(" | "), output_file: path.relative(ROOT, classic), cost_usd: 0 });
  }

  const ai = path.join(dir, "ad.mp4");
  if (existsSync(ai)) continue;
  if (clips.some((c) => !existsSync(c))) {
    console.log(`  ${p.id}: AI ad not built, a clip is missing (see the log; re-run to retry it).`);
    continue;
  }
  let gain = 0;
  const row = await timed(async () => {
    await buildAiAd({ dir, clips, format: "9:16", captions, audio: aiVoice, music: MUSIC, out: ai });
    gain = await matchLoudness(ai, classic);
  });
  await log({ ...row, axis: 2, approach: "ad-assembly-B-reference", model: "ffmpeg", prompt_and_settings: `product=${p.id}; shots=${clips.length}; voice=minimax speed=${AI_VOICE.speed}; music=track.mp3; gain=${gain}dB to match the classic ad's loudness; batch=${batch}${row.note}`, input: p.id, output_file: path.relative(ROOT, ai), cost_usd: 0 });
  console.log(`  ${p.id}: AI ad ${row.status}${row.note}`);
}

await fillCosts();

// ---------- costs ----------
// fal reports usage per endpoint and time window. Costs are written only when the billed
// quantity matches what this run did; otherwise the cells stay empty.
async function fillCosts() {
  const groups = [];
  const done = clipRows.filter((r) => r.status === "completed");
  if (done.length) groups.push({ endpoint: BILLING_ENDPOINT, rows: done, expected: done.length * BILLED_PER_CLIP, weight: () => 1 });
  for (const endpoint of new Set(voiceRows.map((r) => r.model))) {
    const rows = voiceRows.filter((r) => r.model === endpoint && r.status === "completed");
    groups.push({ endpoint, rows, expected: rows.reduce((n, r) => n + r.chars, 0) / 1000, weight: (r) => r.chars });
  }
  const costs = new Map(clipRows.filter((r) => r.status === "failed").map((r) => [r.id, 0]));
  let open = groups;
  for (let attempt = 1; open.length && attempt <= 5; attempt++) {
    await sleep(attempt === 1 ? 90_000 : 60_000);
    const left = [];
    for (const g of open) {
      const u = await falUsage(g.endpoint, windowStart, new Date(Date.now() + 60_000));
      if (u && Math.abs(u.quantity - g.expected) <= g.expected * 0.03) {
        const total = g.rows.reduce((n, r) => n + g.weight(r), 0);
        for (const r of g.rows) costs.set(r.id, Math.round(((u.cost * g.weight(r)) / total) * 10000) / 10000);
        console.log(`  ${g.endpoint}: $${u.cost} for ${g.rows.length} row(s)`);
      } else {
        console.log(`  ${g.endpoint}: waiting (billed ${u ? u.quantity : "nothing"}, expected ${g.expected.toFixed(3)})`);
        left.push(g);
      }
      await sleep(2000);
    }
    open = left;
  }
  const lines = (await readFile(LOG, "utf8")).split("\n").map((line) => {
    const id = line.slice(1, line.indexOf('"', 1));
    return costs.has(id) ? line.replace(/,"",("completed"|"failed"),""$/, (_, status) => `,"${costs.get(id)}",${status},""`) : line;
  });
  await writeFile(LOG, lines.join("\n"));
  if (open.length) console.log("Some costs are still blank; check fal's billing page.");
}

// ---------- helpers ----------
async function timed(fn) {
  const started = Date.now();
  const datetime_utc = new Date().toISOString();
  let status = "completed";
  let note = "";
  try {
    await fn();
  } catch (err) {
    status = "failed";
    note = `; error="${String(err.message).slice(0, 160)}"`;
  }
  return { datetime_utc, time_s: Math.round((Date.now() - started) / 100) / 10, status, note };
}

async function log(row) {
  const full = { ...row, id: `A2-${String(++counter).padStart(3, "0")}` };
  await appendFile(LOG, HEADER.map((h) => `"${String(full[h] ?? "").replace(/"/g, '""')}"`).join(",") + "\n");
  return full;
}

async function generate(body) {
  const job = await fal(`https://${HOST}/${ENDPOINT}`, { method: "POST", body: JSON.stringify(body) });
  const deadline = Date.now() + 25 * 60_000;
  while (Date.now() < deadline) {
    await sleep(8000);
    const st = await fal(`${job.response_url}/status`);
    if (st.status !== "COMPLETED") continue;
    if (st.error) throw new Error(String(st.error));
    const result = await fal(job.response_url);
    if (!result.video?.url) throw new Error("fal finished without a video file.");
    return result.video.url;
  }
  throw new Error("Timed out after 25 minutes.");
}

async function fal(url, init) {
  if (new URL(url).hostname !== HOST) throw new Error("Refusing to send the fal key to another host.");
  const res = await fetch(url, { ...init, headers: { Authorization: `Key ${process.env.FAL_KEY}`, "Content-Type": "application/json" } });
  if (res.ok) return res.json();
  throw new Error(`fal error ${res.status}: ${(await res.text().catch(() => "")).slice(0, 300)}`);
}

async function dataUri(file) {
  const mime = path.extname(file).toLowerCase() === ".png" ? "image/png" : "image/jpeg";
  return `data:${mime};base64,${(await readFile(file)).toString("base64")}`;
}

/** Turns `file`'s volume up or down so it measures the same as `reference`. Returns the gain in dB. */
async function matchLoudness(file, reference) {
  const gain = Math.round(((await loudness(reference)) - (await loudness(file))) * 10) / 10;
  if (Math.abs(gain) < 0.3) return 0;
  const tmp = file.replace(/\.mp4$/, ".gain.mp4");
  await run("ffmpeg", ["-y", "-i", file, "-c:v", "copy", "-af", `volume=${gain}dB,alimiter=limit=0.84:level=false,aresample=48000`, "-c:a", "aac", "-b:a", "192k", tmp]);
  await rename(tmp, file);
  return gain;
}

async function loudness(file) {
  const text = await run("ffmpeg", ["-hide_banner", "-nostats", "-i", file, "-af", "ebur128", "-f", "null", "-"]);
  return Number([...text.matchAll(/I:\s+(-?[\d.]+) LUFS/g)].pop()[1]);
}

async function duration(file) {
  return Number((await run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file])).trim());
}

function run(cmd, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve(out) : reject(new Error(`${cmd} failed: ${out.slice(-200)}`))));
  });
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}
