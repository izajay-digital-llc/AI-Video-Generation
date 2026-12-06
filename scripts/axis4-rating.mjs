// Builds the Client's rating pack for the Axis 4 variants (10 ads x 3 formats x 2 languages). Free: runs locally.
//
//   npm run axis4:rating
//
//   data/axis4/rating/         send this folder: videos with random IDs, reference photos and rating-sheet.csv
//   data/axis4/rating-key.csv  keep this back: it links each ID to its ad, format, language, model and voice
// The rater can see and hear the format and language. The random IDs hide the file names, model and voice service.
// IDs already given are kept when the script is run again, and scores typed into the sheet are not overwritten.

import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { csv, parseCsv, readLog, run } from "./lib/fal-run.mjs";

const OUT = "data/axis4/out";
const PACK = "data/axis4/rating";
const KEY = "data/axis4/rating-key.csv";
const SHEET = path.join(PACK, "rating-sheet.csv");
const FORMATS = ["9:16", "1:1", "16:9"];
const LANGUAGES = { fr: "French", en: "English" };

const products = JSON.parse(await readFile("data/axis2/products.json", "utf8"));
const ads = JSON.parse(await readFile("data/axis4/ads.json", "utf8"));
const log = await readLog("data/test-log.csv");
const known = new Map();
if (existsSync(KEY)) for (const [id, product, format, lang] of parseCsv(await readFile(KEY, "utf8")).slice(1)) known.set(`${product}|${format}|${lang}`, id);

await mkdir(path.join(PACK, "videos"), { recursive: true });
await mkdir(path.join(PACK, "reference"), { recursive: true });
const items = [];
for (const { id: productId } of ads) {
  const p = products.find((x) => x.id === productId);
  const reference = p.shots[0].photo;
  const refName = `${p.id}${path.extname(reference)}`;
  await copyFile(reference, path.join(PACK, "reference", refName));
  // The voice service of the original ad (variant B), used for both languages.
  const voice = log
    .filter((r) => r.approach === "ad-assembly-B" && r.status === "completed" && r.prompt_and_settings.startsWith(`product=${p.id};`))
    .map((r) => /voice=(\w+)/.exec(r.prompt_and_settings)?.[1])
    .filter(Boolean)
    .at(-1);
  if (!voice) throw new Error(`No voice found in the log for ${p.id}-B`);
  for (const format of FORMATS)
    for (const lang of Object.keys(LANGUAGES)) {
      const source = path.join(OUT, p.id, `${format.replace(":", "x")}-${lang}.mp4`);
      if (!existsSync(source)) throw new Error(`Missing variant: ${source}`);
      const k = `${p.id}|${format}|${lang}`;
      let id = known.get(k);
      if (!id) {
        do id = `V-${randomBytes(3).toString("hex").toUpperCase()}`;
        while ([...known.values()].includes(id));
        known.set(k, id);
      }
      // Same picture and sound, metadata removed.
      await run("ffmpeg", ["-v", "error", "-y", "-i", source, "-map_metadata", "-1", "-c", "copy", "-movflags", "+faststart", path.join(PACK, "videos", `${id}.mp4`)]);
      items.push({ id, product: p.id, title: p.title, format, lang, model: Number(p.id.slice(1)) % 2 ? "hailuo" : "seedance", voice, refName });
    }
}

const write = (file, rows) => writeFile(file, rows.map((r) => r.map(csv).join(",")).join("\n") + "\n");
await write(KEY, [["variant_id", "product", "format", "language", "video_model", "voice_service"], ...items.map((x) => [x.id, x.product, x.format, x.lang, x.model, x.voice])]);

const COLUMNS = ["variant_id", "video", "product", "reference_photo", "language", "usable_without_editing_yes_no", "product_consistency_1_to_5", "voice_naturalness_1_to_5", "pronunciation_1_to_5", "skin_and_hair_1_to_5_if_shown", "comment"];
const filled = new Map();
if (existsSync(SHEET)) for (const r of parseCsv(await readFile(SHEET, "utf8")).slice(1)) filled.set(r[0], r.slice(5));
await write(SHEET, [COLUMNS, ...items.sort((a, b) => a.id.localeCompare(b.id)).map((x) => [x.id, `videos/${x.id}.mp4`, x.title, `reference/${x.refName}`, LANGUAGES[x.lang], ...(filled.get(x.id) ?? ["", "", "", "", "", ""])])]);

console.log(`${items.length} variants written to ${PACK}. Keep ${KEY} to yourself until the ratings are back.`);
