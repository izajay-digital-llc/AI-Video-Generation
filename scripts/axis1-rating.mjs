// Builds the Client's blind rating pack for Axis 1. Free: runs ffmpeg locally.
//
//   npm run axis1:rating              (add --mock to use the mock outputs)
//
// One "set" is the shots of one product by one approach and model, joined into one video with a random ID.
//   data/axis1/rating/         send this folder: videos, reference photos and rating-sheet.csv
//   data/axis1/rating-key.csv  keep this back: it says which approach and model each ID is
// IDs already given are kept when the script is run again, and a filled-in sheet is never overwritten.

import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { csv, parseArgs, parseCsv, run } from "./lib/fal-run.mjs";

const args = parseArgs(process.argv.slice(2));
const mock = args.mock ? "-mock" : "";
const OUT = `data/axis1/out${mock}`;
const PACK = `data/axis1/rating${mock}`;
const KEY = `data/axis1/rating-key${mock}.csv`;
const SHEET = path.join(PACK, "rating-sheet.csv");
/** Products where a person or mannequin appears, so skin tone and hair rendering is rated. */
const SKIN = new Set(["P01", "P06", "P09"]);

/** Approaches 3 and 4 run on replacement versions for two families (docs/axis1-plan.md). */
const KEYFRAME_VERSION = { seedance: "seedance-pro", wan: "wan-vace" };

const products = JSON.parse(await readFile("data/axis1/products.json", "utf8"));
const known = new Map();
if (existsSync(KEY)) for (const [id, product, approach, model] of parseCsv(await readFile(KEY, "utf8")).slice(1)) known.set(`${product}|${approach}|${model}`, id);

await mkdir(path.join(PACK, "sets"), { recursive: true });
const sets = [];
const incomplete = [];
for (const p of products) {
  for (const approach of [1, 2, 3, 4]) {
    for (const family of ["hailuo", "seedance", "wan"]) {
      const model = (approach >= 3 && KEYFRAME_VERSION[family]) || family;
      const clips = [1, 2, 3, 4].map((n) => path.join(OUT, p.id, `a${approach}-${model}-shot${n}.mp4`));
      const have = clips.filter((c) => existsSync(c));
      if (have.length === 0) continue;
      if (have.length < 4) incomplete.push(`${p.id} approach ${approach} ${model}: ${have.length} of 4 shots`);
      const k = `${p.id}|${approach}|${model}`;
      let id = known.get(k);
      if (!id) {
        do id = `S-${randomBytes(3).toString("hex").toUpperCase()}`;
        while ([...known.values()].includes(id));
        known.set(k, id);
      }
      const shots = clips.map((c, i) => (existsSync(c) ? i + 1 : null)).filter(Boolean);
      const file = path.join(PACK, "sets", `${id}.mp4`);
      // Same frame for every set (fitted, never cropped), a short gap between shots, no metadata.
      const filter = have.map((_, i) => `[${i}:v]scale=720:1280:force_original_aspect_ratio=decrease,pad=720:1280:(ow-iw)/2:(oh-ih)/2:black,fps=24,setsar=1,tpad=stop_duration=0.4:color=black[v${i}]`).join(";");
      await run("ffmpeg", ["-v", "error", "-y", ...have.flatMap((c) => ["-i", c]), "-filter_complex", `${filter};${have.map((_, i) => `[v${i}]`).join("")}concat=n=${have.length}:v=1:a=0[v]`, "-map", "[v]", "-map_metadata", "-1", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "+faststart", file]);
      sets.push({ id, product: p, approach, model, shots });
    }
  }
}
if (sets.length === 0) {
  console.error(`No clips in ${OUT}.`);
  process.exit(1);
}

const refs = path.join(PACK, "reference");
await mkdir(refs, { recursive: true });
for (const s of sets) await copyFile(s.product.reference_photo, path.join(refs, `${s.product.id}${path.extname(s.product.reference_photo)}`));

const write = (file, rows) => writeFile(file, rows.map((r) => r.map(csv).join(",")).join("\n") + "\n");
await write(KEY, [["set_id", "product", "approach", "model"], ...[...known].map(([k, id]) => [id, ...k.split("|")])]);

// Sorted by random ID, so the order says nothing about approach or model. Scores already typed in are kept.
const COLUMNS = ["set_id", "video", "reference_photo", "shots_in_video", "consistency_1_to_5", "usable_shot_1_yes_no", "usable_shot_2_yes_no", "usable_shot_3_yes_no", "usable_shot_4_yes_no", "skin_and_hair_1_to_5", "comment"];
const filled = new Map();
if (existsSync(SHEET)) for (const r of parseCsv(await readFile(SHEET, "utf8")).slice(1)) filled.set(r[0], r.slice(4));
const rows = sets
  .sort((a, b) => a.id.localeCompare(b.id))
  .map((s) => {
    const empty = ["", ...[1, 2, 3, 4].map((n) => (s.shots.includes(n) ? "" : "no shot")), SKIN.has(s.product.id) ? "" : "not applicable", ""];
    return [s.id, `sets/${s.id}.mp4`, `reference/${s.product.id}${path.extname(s.product.reference_photo)}`, s.shots.join(" "), ...(filled.get(s.id) ?? empty)];
  });
await write(SHEET, [COLUMNS, ...rows]);

console.log(`${sets.length} sets written to ${PACK}. Keep ${KEY} to yourself until the ratings are back.`);
if (incomplete.length) console.log(`Incomplete sets (failed or missing clips):\n  ${incomplete.join("\n  ")}`);
