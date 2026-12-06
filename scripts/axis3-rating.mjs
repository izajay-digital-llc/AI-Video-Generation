// Builds the Client's blind rating pack for Axis 3. Free: runs ffmpeg locally.
//
//   npm run axis3:rating              (add --mock to use the mock outputs)
//
//   data/axis3/rating/         send this folder: clips with random IDs and rating-sheet.csv
//   data/axis3/rating-key.csv  keep this back: it says which clips used a rewritten prompt
// The sheet shows the brief as typed, never the rewritten prompt. IDs already given are kept when the
// script is run again, and scores already typed into the sheet are not overwritten.

import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { csv, parseArgs, parseCsv, run } from "./lib/fal-run.mjs";

const args = parseArgs(process.argv.slice(2));
const mock = args.mock ? "-mock" : "";
const OUT = `data/axis3/out${mock}`;
const PACK = `data/axis3/rating${mock}`;
const KEY = `data/axis3/rating-key${mock}.csv`;
const SHEET = path.join(PACK, "rating-sheet.csv");

const briefs = JSON.parse(await readFile("data/axis3/briefs.json", "utf8"));
const known = new Map();
if (existsSync(KEY)) for (const [id, brief, version, model] of parseCsv(await readFile(KEY, "utf8")).slice(1)) known.set(`${brief}|${version}|${model}`, id);

await mkdir(path.join(PACK, "clips"), { recursive: true });
const items = [];
const missing = [];
for (const b of briefs) {
  for (const version of ["raw", "improved"]) {
    const source = path.join(OUT, `B${String(b.n).padStart(2, "0")}`, `${version}-${b.model}.mp4`);
    if (!existsSync(source)) {
      missing.push(`brief ${b.n} ${version}`);
      continue;
    }
    const k = `${b.n}|${version}|${b.model}`;
    let id = known.get(k);
    if (!id) {
      do id = `P-${randomBytes(3).toString("hex").toUpperCase()}`;
      while ([...known.values()].includes(id));
      known.set(k, id);
    }
    // Same frame for every clip (fitted, never cropped), no sound track, no metadata.
    await run("ffmpeg", ["-v", "error", "-y", "-i", source, "-vf", "scale=720:1280:force_original_aspect_ratio=decrease,pad=720:1280:(ow-iw)/2:(oh-ih)/2:black,fps=24,setsar=1", "-an", "-map_metadata", "-1", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "+faststart", path.join(PACK, "clips", `${id}.mp4`)]);
    items.push({ id, brief: b });
  }
}
if (items.length === 0) {
  console.error(`No clips in ${OUT}.`);
  process.exit(1);
}

const write = (file, rows) => writeFile(file, rows.map((r) => r.map(csv).join(",")).join("\n") + "\n");
await write(KEY, [["clip_id", "brief", "version", "model"], ...[...known].map(([k, id]) => [id, ...k.split("|")])]);

// Sorted by random ID, so the order says nothing about which version a clip is.
const COLUMNS = ["clip_id", "video", "brief", "overall_1_to_5", "usable_yes_no", "skin_and_hair_1_to_5_if_a_person_appears", "comment"];
const filled = new Map();
if (existsSync(SHEET)) for (const r of parseCsv(await readFile(SHEET, "utf8")).slice(1)) filled.set(r[0], r.slice(3));
await write(SHEET, [COLUMNS, ...items.sort((a, b) => a.id.localeCompare(b.id)).map((x) => [x.id, `clips/${x.id}.mp4`, x.brief.brief, ...(filled.get(x.id) ?? ["", "", "", ""])])]);

console.log(`${items.length} clips written to ${PACK}. Keep ${KEY} to yourself until the ratings are back.`);
if (missing.length) console.log(`Missing (failed or not generated): ${missing.join(", ")}`);
