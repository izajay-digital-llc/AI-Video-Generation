// Axis 10 automatic similarity for the 30 repeated clips. Free: runs on this computer.
// Same method as Axis 1: DINOv2 small (CLS token), cosine similarity, frames at 10%, 50% and 90%.
//
//   npm run axis10:similarity
//
// Output: data/axis10/similarity.csv (per clip) and a per-model summary on screen. across_runs compares the
// frames of one run with the frames of the model's other runs: higher means the repeats look more alike.

import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { AutoModel, AutoProcessor, RawImage } from "@huggingface/transformers";
import { csv, run } from "./lib/fal-run.mjs";

const product = JSON.parse(await readFile("data/axis2/products.json", "utf8")).find((p) => p.id === "P01");
const processor = await AutoProcessor.from_pretrained("Xenova/dinov2-small");
const model = await AutoModel.from_pretrained("Xenova/dinov2-small", { dtype: "fp32" });
async function embed(file) {
  const image = (await RawImage.read(file)).rgb();
  const { last_hidden_state: h } = await model(await processor(image));
  const v = Array.from(h.data.slice(0, h.dims[2]));
  const n = Math.hypot(...v);
  return v.map((x) => x / n);
}
const cos = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);
const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;

const reference = await embed(product.shots[0].photo);
const tmp = await mkdtemp(path.join(os.tmpdir(), "axis10-"));
const clips = [];
try {
  for (const m of ["hailuo", "seedance", "wan"])
    for (let n = 1; n <= 10; n++) {
      const file = `data/axis10/out/${m}/run-${String(n).padStart(2, "0")}.mp4`;
      if (!existsSync(file)) continue;
      const length = Number((await run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file])).trim());
      const vectors = [];
      for (const [k, at] of [0.1, 0.5, 0.9].entries()) {
        const out = path.join(tmp, `${m}-${n}-${k}.png`);
        await run("ffmpeg", ["-v", "error", "-y", "-ss", (length * at).toFixed(3), "-i", file, "-frames:v", "1", out]);
        vectors.push(await embed(out));
      }
      clips.push({ m, n, file, vectors, frames: vectors.map((v) => cos(v, reference)) });
    }
} finally {
  await rm(tmp, { recursive: true, force: true });
}
for (const c of clips) {
  c.toReference = mean(c.frames);
  c.across = mean(clips.filter((o) => o.m === c.m && o !== c).flatMap((o) => c.vectors.flatMap((a) => o.vectors.map((b) => cos(a, b)))));
}
await writeFile("data/axis10/similarity.csv", [["model", "run", "file", "to_reference", "frame_10", "frame_50", "frame_90", "across_runs"], ...clips.map((c) => [c.m, c.n, c.file, c.toReference.toFixed(4), ...c.frames.map((x) => x.toFixed(4)), c.across.toFixed(4)])].map((r) => r.map(csv).join(",")).join("\n") + "\n");
for (const m of ["hailuo", "seedance", "wan"]) {
  const s = clips.filter((c) => c.m === m);
  const r = s.map((c) => c.toReference);
  const sd = Math.sqrt(r.reduce((a, x) => a + (x - mean(r)) ** 2, 0) / (r.length - 1));
  console.log(`${m}\tclips ${s.length}\tto_reference ${mean(r).toFixed(3)} (sd ${sd.toFixed(3)}, ${Math.min(...r).toFixed(3)}-${Math.max(...r).toFixed(3)})\tframes ${[0, 1, 2].map((i) => mean(s.map((c) => c.frames[i])).toFixed(3)).join("/")}\tacross_runs ${mean(s.map((c) => c.across)).toFixed(3)}`);
}
