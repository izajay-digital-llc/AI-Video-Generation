// Axis 5: automatic quality check, local part. Free: ffmpeg and DINOv2 on this computer.
//
//   npm run axis5
//
// Gives every output of Axes 1 to 4 a verdict (flagged or not) from fixed rules, to be compared later with
// the Client's blind "usable" ratings (kappa, false accepts, false rejects). Method: docs/axis5-plan.md.
// The thresholds were set before any rating was seen. Do not tune them on the ratings they are judged by.
//
// Output: data/axis5/checks-local.csv (one line per video). Do not share it with the rater.

import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { csv, run } from "./lib/fal-run.mjs";

export const THRESHOLDS = {
  /** Share of the video that is (nearly) black. */
  black: 0.1,
  /** Share of the video where the picture does not change at all. */
  frozen: 0.8,
  /** Lowest allowed similarity between two moments of the same shot (a lower value means the content changed a lot). */
  stability: 0.5,
  /** Lowest allowed similarity to the product photo, where there is one (below this the product is likely absent). */
  reference: 0.3,
};
const MODEL = "Xenova/dinov2-small";

const axis1 = JSON.parse(await readFile("data/axis1/products.json", "utf8"));
const axis2 = JSON.parse(await readFile("data/axis2/products.json", "utf8"));
const items = [];
const add = (axis, key, file, shots, references = []) => existsSync(file) && items.push({ axis, key, file, shots, references });

// Axis 1: the final set only (the replacement versions for approaches 3 and 4 on two families).
for (const p of axis1.filter((x) => !x.alternate))
  for (const a of [1, 2, 3, 4])
    for (const family of ["hailuo", "seedance", "wan"]) {
      const model = (a >= 3 && { seedance: "seedance-pro", wan: "wan-vace" }[family]) || family;
      for (const n of [1, 2, 3, 4]) add(1, `${p.id} approach ${a} ${family} shot ${n}`, `data/axis1/out/${p.id}/a${a}-${model}-shot${n}.mp4`, 1, [p.reference_photo]);
    }
for (const p of axis2) for (const v of ["A", "B", "C"]) add(2, `${p.id}-${v}`, `data/axis2/out/${p.id}-${v}/ad.mp4`, p.shots.length, p.shots.map((s) => s.photo));
if (existsSync("data/axis3/out"))
  for (const dir of (await readdir("data/axis3/out")).filter((d) => /^B\d\d$/.test(d)).sort())
    for (const f of (await readdir(`data/axis3/out/${dir}`)).filter((f) => f.endsWith(".mp4"))) add(3, `${dir} ${f.split("-")[0]}`, `data/axis3/out/${dir}/${f}`, 1);
if (existsSync("data/axis4/out"))
  for (const dir of (await readdir("data/axis4/out")).sort()) {
    const p = axis2.find((x) => x.id === dir);
    if (p) for (const f of (await readdir(`data/axis4/out/${dir}`)).filter((f) => f.endsWith(".mp4"))) add(4, `${dir} ${f.replace(".mp4", "")}`, `data/axis4/out/${dir}/${f}`, p.shots.length, p.shots.map((s) => s.photo));
  }
console.log(`${items.length} videos: ${[1, 2, 3, 4].map((a) => `axis ${a}: ${items.filter((x) => x.axis === a).length}`).join(", ")}`);

const { AutoModel, AutoProcessor, RawImage } = await import("@huggingface/transformers");
const processor = await AutoProcessor.from_pretrained(MODEL);
const model = await AutoModel.from_pretrained(MODEL, { dtype: "fp32" });
const cache = new Map();
async function embed(file, keep = false) {
  if (cache.has(file)) return cache.get(file);
  const image = (await RawImage.read(file)).rgb();
  const { last_hidden_state: h } = await model(await processor(image));
  const v = Array.from(h.data.slice(0, h.dims[2]));
  const n = Math.hypot(...v);
  const unit = v.map((x) => x / n);
  if (keep) cache.set(file, unit);
  return unit;
}
const cos = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);

/** ffmpeg writes detector results to stderr. */
function detect(file, filter) {
  return new Promise((resolve, reject) => {
    const p = spawn("ffmpeg", ["-nostats", "-i", file, "-vf", filter, "-an", "-f", "null", "-"], { stdio: ["ignore", "ignore", "pipe"] });
    let err = "";
    p.stderr.on("data", (d) => (err += d));
    p.on("error", reject);
    p.on("close", (code) => (code === 0 ? resolve(err) : reject(new Error(`ffmpeg could not read ${file}`))));
  });
}
const total = (text, re) => [...text.matchAll(re)].reduce((s, m) => s + Number(m[1]), 0);

const tmp = await mkdtemp(path.join(os.tmpdir(), "axis5-"));
const results = [];
try {
  for (const [i, item] of items.entries()) {
    const r = { ...item, flags: [] };
    try {
      r.seconds = Number((await run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", item.file])).trim());
      const log = await detect(item.file, "blackdetect=d=0.1:pix_th=0.10,freezedetect=n=0.001:d=0.5");
      r.black = Math.min(1, total(log, /black_duration:([\d.]+)/g) / r.seconds);
      // A freeze that lasts to the end has a start but no duration.
      let frozen = total(log, /freeze_duration: ([\d.]+)/g);
      const starts = [...log.matchAll(/freeze_start: ([\d.]+)/g)];
      if (starts.length > [...log.matchAll(/freeze_end/g)].length) frozen += r.seconds - Number(starts.at(-1)[1]);
      r.frozen = Math.min(1, frozen / r.seconds);
      // Two moments inside each shot (shots of an ad are equal slices of its length).
      const pairs = [];
      const all = [];
      for (let s = 0; s < item.shots; s++) {
        const vectors = [];
        for (const at of [0.15, 0.85]) {
          const out = path.join(tmp, `${i}-${s}-${at}.png`);
          await run("ffmpeg", ["-v", "error", "-y", "-ss", ((r.seconds * (s + at)) / item.shots).toFixed(3), "-i", item.file, "-frames:v", "1", out]);
          vectors.push(await embed(out));
        }
        pairs.push(cos(...vectors));
        all.push(...vectors);
      }
      r.stability = Math.min(...pairs);
      if (item.references.length) {
        const refs = [];
        for (const f of item.references) refs.push(await embed(f, true));
        r.reference = all.reduce((sum, v) => sum + Math.max(...refs.map((x) => cos(v, x))), 0) / all.length;
      }
      if (r.black > THRESHOLDS.black) r.flags.push("black");
      if (r.frozen > THRESHOLDS.frozen) r.flags.push("frozen");
      if (r.stability < THRESHOLDS.stability) r.flags.push("unstable");
      if (r.reference !== undefined && r.reference < THRESHOLDS.reference) r.flags.push("unlike-product");
    } catch (err) {
      r.flags.push("unreadable");
      console.log(`  ${item.key}: ${err.message}`);
    }
    results.push(r);
    if ((i + 1) % 50 === 0) console.log(`  ${i + 1}/${items.length} checked`);
  }
} finally {
  await rm(tmp, { recursive: true, force: true });
}

const f = (x) => (x === undefined ? "" : x.toFixed(3));
await mkdir("data/axis5", { recursive: true });
await writeFile(
  "data/axis5/checks-local.csv",
  [["axis", "item", "file", "seconds", "black_share", "frozen_share", "stability", "to_reference", "flags", "flagged"], ...results.map((r) => [r.axis, r.key, r.file, f(r.seconds), f(r.black), f(r.frozen), f(r.stability), f(r.reference), r.flags.join(" "), r.flags.length ? "yes" : "no"])]
    .map((row) => row.map(csv).join(","))
    .join("\n") + "\n",
);
for (const axis of [1, 2, 3, 4]) {
  const s = results.filter((r) => r.axis === axis);
  const by = {};
  for (const r of s) for (const flag of r.flags) by[flag] = (by[flag] ?? 0) + 1;
  console.log(`axis ${axis}: ${s.filter((r) => r.flags.length).length} of ${s.length} flagged ${JSON.stringify(by)}`);
}
