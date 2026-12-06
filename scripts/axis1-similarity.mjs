// Axis 1 automatic image similarity (contract A3). Free: runs on this computer.
//
//   npm run axis1:similarity -- --dry-run     list the clips and extract the frames, no model needed
//   npm run axis1:similarity                  score them (needs @huggingface/transformers and the model)
//
// Embedding: DINOv2 small (CLS token), cosine similarity. Three frames per clip, at 10%, 50% and 90%.
//   to_reference   frame vs the real product photo (every approach)
//   to_master      frame vs the generated product image (approach 3, which never sees the real photo)
//   across_shots   frames of one shot vs frames of the other shots in the same set (the research question)
// Note when reading the results: approach 2 starts from the real photo itself and approach 4 from images
// derived from it, so to_reference favours them by construction. across_shots does not use the photo.
//
// Output: data/axis1/similarity-clips.csv, similarity-sets.csv and similarity-summary.csv

import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { csv, parseArgs, run } from "./lib/fal-run.mjs";

const args = parseArgs(process.argv.slice(2));
const MODEL = "Xenova/dinov2-small";
const OUT = "data/axis1/out";
const FRAMES = [0.1, 0.5, 0.9];
/** Approaches 3 and 4 run on replacement versions for two families (docs/axis1-plan.md). */
const KEYFRAME_VERSION = { seedance: "seedance-pro", wan: "wan-vace" };

const products = JSON.parse(await readFile("data/axis1/products.json", "utf8"));
const clips = [];
const missing = [];
for (const p of products.filter((x) => !x.alternate)) {
  for (const approach of [1, 2, 3, 4]) {
    for (const family of ["hailuo", "seedance", "wan"]) {
      const version = (approach >= 3 && KEYFRAME_VERSION[family]) || family;
      for (const shot of [1, 2, 3, 4]) {
        const file = path.join(OUT, p.id, `a${approach}-${version}-shot${shot}.mp4`);
        (existsSync(file) ? clips : missing).push({ p, approach, family, version, shot, file });
      }
    }
  }
}
console.log(`${clips.length} clips found, ${missing.length} missing${missing.length ? ": " + missing.map((c) => path.basename(c.file, ".mp4") + " " + c.p.id).join(", ") : ""}`);
if (clips.length === 0) process.exit(1);

const tmp = await mkdtemp(path.join(os.tmpdir(), "axis1-frames-"));
try {
  for (const [i, c] of clips.entries()) {
    const seconds = Number((await run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", c.file])).trim());
    c.frames = [];
    for (const [k, at] of FRAMES.entries()) {
      const out = path.join(tmp, `${i}-${k}.png`);
      await run("ffmpeg", ["-v", "error", "-y", "-ss", (seconds * at).toFixed(3), "-i", c.file, "-frames:v", "1", out]);
      if (!existsSync(out)) throw new Error(`No frame at ${at} of ${c.file}`);
      c.frames.push(out);
    }
  }
  console.log(`${clips.length * FRAMES.length} frames extracted.`);
  if (!args["dry-run"]) await score();
} finally {
  await rm(tmp, { recursive: true, force: true });
}

async function score() {
  let transformers;
  try {
    transformers = await import("@huggingface/transformers");
  } catch {
    console.error("@huggingface/transformers is not installed. Install it with: npm install --save-dev @huggingface/transformers@4.3.2");
    process.exitCode = 1;
    return;
  }
  const { AutoModel, AutoProcessor, RawImage } = transformers;
  const processor = await AutoProcessor.from_pretrained(MODEL);
  const model = await AutoModel.from_pretrained(MODEL, { dtype: "fp32" });

  const cache = new Map();
  async function embed(file) {
    if (!cache.has(file)) {
      const image = (await RawImage.read(file)).rgb();
      const { last_hidden_state: h } = await model(await processor(image));
      const v = Array.from(h.data.slice(0, h.dims[2])); // CLS token
      const n = Math.hypot(...v);
      cache.set(file, v.map((x) => x / n));
    }
    return cache.get(file);
  }
  const cos = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);
  const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
  const round = (x) => (x === null ? "" : x.toFixed(4));

  for (const [i, c] of clips.entries()) {
    c.vectors = [];
    for (const f of c.frames) c.vectors.push(await embed(f));
    const reference = await embed(c.p.reference_photo);
    c.toReference = mean(c.vectors.map((v) => cos(v, reference)));
    const master = path.join(OUT, c.p.id, "keyframes", "master.png");
    const m = c.approach === 3 && existsSync(master) ? await embed(master) : null;
    c.toMaster = m ? mean(c.vectors.map((v) => cos(v, m))) : null;
    if ((i + 1) % 24 === 0) console.log(`  ${i + 1}/${clips.length} clips scored`);
  }

  const sets = new Map();
  for (const c of clips) {
    const k = `${c.p.id}|${c.approach}|${c.family}`;
    if (!sets.has(k)) sets.set(k, []);
    sets.get(k).push(c);
  }
  const setRows = [...sets.values()].map((cs) => {
    const pairs = [];
    for (let i = 0; i < cs.length; i++) for (let j = i + 1; j < cs.length; j++) for (const a of cs[i].vectors) for (const b of cs[j].vectors) pairs.push(cos(a, b));
    const [c] = cs;
    return { product: c.p.id, approach: c.approach, family: c.family, version: c.version, shots: cs.length, toReference: mean(cs.map((x) => x.toReference)), toMaster: c.approach === 3 ? mean(cs.map((x) => x.toMaster)) : null, across: mean(pairs) };
  });

  const write = (file, rows) => writeFile(file, rows.map((r) => r.map(csv).join(",")).join("\n") + "\n");
  await mkdir("data/axis1", { recursive: true });
  await write("data/axis1/similarity-clips.csv", [["product", "approach", "family", "version", "shot", "file", "to_reference", "to_master"], ...clips.map((c) => [c.p.id, c.approach, c.family, c.version, c.shot, c.file, round(c.toReference), round(c.toMaster)])]);
  await write("data/axis1/similarity-sets.csv", [["product", "approach", "family", "version", "shots", "to_reference", "to_master", "across_shots"], ...setRows.map((s) => [s.product, s.approach, s.family, s.version, s.shots, round(s.toReference), round(s.toMaster), round(s.across)])]);

  // Means over products (each set counts once). A set with a single shot has no across-shots value.
  const summary = [["approach", "family", "sets", "to_reference", "to_master", "across_shots"]];
  for (const approach of [1, 2, 3, 4]) {
    for (const family of ["hailuo", "seedance", "wan", "all"]) {
      const s = setRows.filter((x) => x.approach === approach && (family === "all" || x.family === family));
      const avg = (key) => mean(s.map((x) => x[key]).filter((x) => x !== null));
      summary.push([approach, family, s.length, round(avg("toReference")), round(avg("toMaster")), round(avg("across"))]);
    }
  }
  await write("data/axis1/similarity-summary.csv", summary);
  console.log(summary.map((r) => r.join("\t")).join("\n"));
}
