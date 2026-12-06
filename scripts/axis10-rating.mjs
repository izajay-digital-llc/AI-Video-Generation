// Builds the Client's blind rating pack for the 30 repeated Axis 10 clips. Free: runs ffmpeg locally.
//
//   npm run axis10:rating
//
//   data/axis10/rating/         send this folder: clips with random IDs, the product photo and rating-sheet.csv
//   data/axis10/rating-key.csv  keep this back: it says which model and run each ID is
// Clips are converted to 720x720 (all are square already). Length and frame rate are left as generated, so a
// longer clip can still be told apart. Originals are not touched. IDs and typed scores are kept on a rerun.

import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { csv, parseCsv, run } from "./lib/fal-run.mjs";

const PACK = "data/axis10/rating";
const KEY = "data/axis10/rating-key.csv";
const SHEET = path.join(PACK, "rating-sheet.csv");
const product = JSON.parse(await readFile("data/axis2/products.json", "utf8")).find((p) => p.id === "P01");
const photo = product.shots[0].photo;
const refName = `reference${path.extname(photo)}`;

const known = new Map();
if (existsSync(KEY)) for (const [id, model, n] of parseCsv(await readFile(KEY, "utf8")).slice(1)) known.set(`${model}|${n}`, id);
await mkdir(path.join(PACK, "clips"), { recursive: true });
await copyFile(photo, path.join(PACK, refName));
const items = [];
for (const model of ["hailuo", "seedance", "wan"])
  for (let n = 1; n <= 10; n++) {
    const source = `data/axis10/out/${model}/run-${String(n).padStart(2, "0")}.mp4`;
    if (!existsSync(source)) continue; // a failed run has no clip to rate
    let id = known.get(`${model}|${n}`);
    if (!id) {
      do id = `R-${randomBytes(3).toString("hex").toUpperCase()}`;
      while ([...known.values()].includes(id));
      known.set(`${model}|${n}`, id);
    }
    await run("ffmpeg", ["-v", "error", "-y", "-i", source, "-vf", "scale=720:720:flags=lanczos,setsar=1", "-c:v", "libx264", "-crf", "18", "-pix_fmt", "yuv420p", "-an", "-map_metadata", "-1", "-fflags", "+bitexact", "-movflags", "+faststart", path.join(PACK, "clips", `${id}.mp4`)]);
    items.push({ id, model, n });
  }

const write = (file, rows) => writeFile(file, rows.map((r) => r.map(csv).join(",")).join("\n") + "\n");
await write(KEY, [["clip_id", "model", "run"], ...items.map((x) => [x.id, x.model, x.n])]);
const FIXED = ["clip_id", "video", "product", "reference_photo"];
const SCORES = ["usable_without_editing_yes_no", "product_consistency_1_to_5", "comment"];
const filled = new Map();
if (existsSync(SHEET)) for (const r of parseCsv(await readFile(SHEET, "utf8")).slice(1)) filled.set(r[0], r.slice(FIXED.length));
await write(SHEET, [[...FIXED, ...SCORES], ...items.sort((a, b) => a.id.localeCompare(b.id)).map((x) => [x.id, `clips/${x.id}.mp4`, product.title, refName, ...(filled.get(x.id) ?? SCORES.map(() => ""))])]);
console.log(`${items.length} clips written to ${PACK}. Keep ${KEY} to yourself until the ratings are back.`);
