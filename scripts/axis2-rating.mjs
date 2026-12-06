// Builds the Client's blind rating pack for the Axis 2 ads (variants A, B and C). Free: runs locally.
//
//   node scripts/axis2-rating.mjs
//
//   data/axis2/rating/         send this folder: ads with random IDs, reference photos and rating-sheet.csv
//   data/axis2/rating-key.csv  keep this back: it says which variant, model and voice each ID is
// IDs already given are kept when the script is run again, and scores typed into the sheet are not overwritten.

import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { csv, parseCsv, readLog, run } from "./lib/fal-run.mjs";

const OUT = "data/axis2/out";
const PACK = "data/axis2/rating";
const KEY = "data/axis2/rating-key.csv";
const SHEET = path.join(PACK, "rating-sheet.csv");

const products = JSON.parse(await readFile("data/axis2/products.json", "utf8"));
const log = await readLog("data/test-log.csv");
const known = new Map();
if (existsSync(KEY)) for (const [id, product, variant] of parseCsv(await readFile(KEY, "utf8")).slice(1)) known.set(`${product}|${variant}`, id);

await mkdir(path.join(PACK, "ads"), { recursive: true });
await mkdir(path.join(PACK, "reference"), { recursive: true });
const items = [];
for (const p of products) {
  const reference = p.shots[0].photo;
  const refName = `${p.id}${path.extname(reference)}`;
  for (const variant of ["A", "B", "C"]) {
    const source = path.join(OUT, `${p.id}-${variant}`, "ad.mp4");
    if (!existsSync(source)) throw new Error(`Missing ad: ${source}`);
    const k = `${p.id}|${variant}`;
    let id = known.get(k);
    if (!id) {
      do id = `AD-${randomBytes(3).toString("hex").toUpperCase()}`;
      while ([...known.values()].includes(id));
      known.set(k, id);
    }
    // Same picture and sound, metadata removed.
    await run("ffmpeg", ["-v", "error", "-y", "-i", source, "-map_metadata", "-1", "-c", "copy", "-movflags", "+faststart", path.join(PACK, "ads", `${id}.mp4`)]);
    await copyFile(reference, path.join(PACK, "reference", refName));
    // The voice is the one named by the latest assembly of this ad; the model follows the product number.
    const voice = log
      // Variant C uses a copy of the variant B voice file.
      .filter((r) => r.approach === `ad-assembly-${variant === "C" ? "B" : variant}` && r.status === "completed" && r.prompt_and_settings.startsWith(`product=${p.id};`))
      .map((r) => /voice=(\w+)/.exec(r.prompt_and_settings)?.[1])
      .filter(Boolean)
      .at(-1);
    if (!voice) throw new Error(`No voice found in the log for ${p.id}-${variant}`);
    const even = variant === "C" ? "seedance-pro" : "seedance";
    items.push({ id, product: p.id, variant, model: Number(p.id.slice(1)) % 2 ? "hailuo" : even, voice, refName });
  }
}

const write = (file, rows) => writeFile(file, rows.map((r) => r.map(csv).join(",")).join("\n") + "\n");
await write(KEY, [["ad_id", "product", "variant", "video_model", "voice_service"], ...items.map((x) => [x.id, x.product, x.variant, x.model, x.voice])]);

const COLUMNS = ["ad_id", "video", "product", "reference_photo", "product_consistency_1_to_5", "usable_without_editing_yes_no", "voice_naturalness_1_to_5", "pronunciation_1_to_5", "skin_and_hair_1_to_5_if_shown", "comment"];
const filled = new Map();
if (existsSync(SHEET)) for (const r of parseCsv(await readFile(SHEET, "utf8")).slice(1)) filled.set(r[0], r.slice(4));
const titles = Object.fromEntries(products.map((p) => [p.id, p.title]));
await write(SHEET, [COLUMNS, ...[...items].sort((a, b) => a.id.localeCompare(b.id)).map((x) => [x.id, `ads/${x.id}.mp4`, titles[x.product], `reference/${x.refName}`, ...(filled.get(x.id) ?? ["", "", "", "", "", ""])])]);

const count = (key) => Object.entries(items.reduce((m, x) => ({ ...m, [x[key]]: (m[x[key]] ?? 0) + 1 }), {})).map(([k, n]) => `${k} ${n}`).join(", ");
console.log(`${items.length} ads written to ${PACK}. Keep ${KEY} to yourself until the ratings are back.`);
console.log(`In the key: ${count("variant")} | ${count("model")} | ${count("voice")}`);
