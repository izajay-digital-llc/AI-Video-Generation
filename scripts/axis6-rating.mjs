// Builds the Client's blind rating pack for the Axis 6 presenter videos (10 products x 3 services). Free: runs locally.
//
//   npm run axis6:rating
//
//   data/axis6/rating/         send this folder: videos with random IDs, reference photos and rating-sheet.csv
//   data/axis6/rating-key.csv  keep this back: it says which product and service each ID is
// All videos are converted to 720x1280 (scaled to fill, a few edge pixels trimmed) so frame size does not give the service away.
// Frame rate and sound are left as generated. Originals in data/axis6/out are not touched.
// IDs already given are kept when the script is run again, and scores typed into the sheet are not overwritten.

import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { csv, parseCsv, run } from "./lib/fal-run.mjs";

const OUT = "data/axis6/out";
const PACK = "data/axis6/rating";
const KEY = "data/axis6/rating-key.csv";
const SHEET = path.join(PACK, "rating-sheet.csv");
const SERVICES = ["fabric", "kling", "heygen"];

const products = JSON.parse(await readFile("data/axis2/products.json", "utf8"));
const presenters = JSON.parse(await readFile("data/axis6/presenters.json", "utf8"));
const known = new Map();
if (existsSync(KEY)) for (const [id, product, service] of parseCsv(await readFile(KEY, "utf8")).slice(1)) known.set(`${product}|${service}`, id);

await mkdir(path.join(PACK, "videos"), { recursive: true });
await mkdir(path.join(PACK, "reference"), { recursive: true });
const items = [];
for (const { id: productId } of presenters) {
  const p = products.find((x) => x.id === productId);
  const reference = p.shots[0].photo;
  const refName = `${p.id}${path.extname(reference)}`;
  await copyFile(reference, path.join(PACK, "reference", refName));
  for (const service of SERVICES) {
    const source = path.join(OUT, p.id, `${service}.mp4`);
    if (!existsSync(source)) throw new Error(`Missing video: ${source}`);
    const k = `${p.id}|${service}`;
    let id = known.get(k);
    if (!id) {
      do id = `PR-${randomBytes(3).toString("hex").toUpperCase()}`;
      while ([...known.values()].includes(id));
      known.set(k, id);
    }
    await run("ffmpeg", [
      "-v", "error", "-y", "-i", source,
      "-vf", "scale=720:1280:force_original_aspect_ratio=increase:flags=lanczos,crop=720:1280,setsar=1",
      "-c:v", "libx264", "-crf", "18", "-preset", "medium", "-pix_fmt", "yuv420p",
      "-c:a", "aac", "-b:a", "160k", "-ar", "44100", "-ac", "2",
      "-map_metadata", "-1", "-fflags", "+bitexact", "-movflags", "+faststart",
      path.join(PACK, "videos", `${id}.mp4`),
    ]);
    items.push({ id, product: p.id, title: p.title, text: p.voiceover.fr, service, refName });
  }
}

const write = (file, rows) => writeFile(file, rows.map((r) => r.map(csv).join(",")).join("\n") + "\n");
await write(KEY, [["video_id", "product", "service"], ...items.map((x) => [x.id, x.product, x.service])]);

const FIXED = ["video_id", "video", "product", "reference_photo", "spoken_text"];
const SCORES = ["realism_1_to_5", "lip_sync_1_to_5", "voice_naturalness_1_to_5", "pronunciation_1_to_5", "skin_and_hair_1_to_5", "product_consistency_1_to_5", "usable_without_editing_yes_no", "comment"];
const filled = new Map();
if (existsSync(SHEET)) for (const r of parseCsv(await readFile(SHEET, "utf8")).slice(1)) filled.set(r[0], r.slice(FIXED.length));
await write(SHEET, [[...FIXED, ...SCORES], ...items.sort((a, b) => a.id.localeCompare(b.id)).map((x) => [x.id, `videos/${x.id}.mp4`, x.title, `reference/${x.refName}`, x.text, ...(filled.get(x.id) ?? SCORES.map(() => ""))])]);

console.log(`${items.length} videos written to ${PACK}. Keep ${KEY} to yourself until the ratings are back.`);
