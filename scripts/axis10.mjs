// Axis 10 runner, part A: the same image-to-video request repeated 10 times on each of the 3 video models.
// Method: docs/axis10-plan.md. Same photo and prompt as the first Axis 2 shot of P01; settings of the Axis 1
// image-to-video clips (shortest duration each model allows); default seed.
//
//   npm run axis10 -- --dry-run
//   npm run axis10 -- --mock [--mock-fail 0.2]    whole set with fake outputs, spends nothing
//   npm run axis10 -- --budget 10                 the 30 runs (run it again to resume after an interruption)
//   npm run axis10 -- --budget 10 --after-fix "…" only after a fault in this script: runs it caused are made again
//   npm run axis10 -- --report [--mock]
//   npm run axis10 -- --fill-costs
//
// One log line per run in data/test-log.csv (A10-NNN). Each run is made once: no retries.

import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { FAL_VIDEO_MODELS } from "../src/lib/providers/fal-models.ts";
import { dataUri, download, logger, parseArgs, readLog, run } from "./lib/fal-run.mjs";
import { budget, fail, failedBefore, fillAfterRun, fillCosts, queued, seconds, step } from "./lib/steps.mjs";

const args = parseArgs(process.argv.slice(2));
const ROOT = process.cwd();
const MOCK = !!args.mock;
const OUT = path.join(ROOT, "data", "axis10", MOCK ? "out-mock" : "out");
const LOG = MOCK ? path.join(OUT, "test-log.mock.csv") : path.join(ROOT, "data", "test-log.csv");
const STATE = path.join(OUT, "batch.json");
const RUNS = 10;
const PRODUCT = "P01";
/** Same wording as the Axis 2 image-to-video shots. */
const MOTION =
  "Camera stays in place, with only a very slow, slight push-in. No rotation, no orbit, no change of viewpoint. The product does not move or turn. Soft studio lighting. No text, no new objects.";
/** Settings and expected USD per clip, as used and billed in Axis 1. */
const MODELS = {
  hailuo: { settings: { duration: "6", resolution: "768P", prompt_optimizer: false }, price: 0.27 },
  seedance: { settings: { aspect_ratio: "auto", resolution: "720p", duration: "3" }, price: 0.066, billedAs: "fal-ai/bytedance/seedance/v1/pro/fast/image-to-video" },
  wan: { settings: { aspect_ratio: "auto", resolution: "720p", num_frames: 49, frames_per_second: 16, enable_prompt_expansion: false }, price: 0.245 },
};
const BILLED_AS = Object.fromEntries(Object.entries(MODELS).filter(([, m]) => m.billedAs).map(([k, m]) => [FAL_VIDEO_MODELS[k].image, m.billedAs]));

if (args["fill-costs"]) {
  await fillCosts(LOG, 10, { billedAs: BILLED_AS });
  process.exit(0);
}

const product = JSON.parse(await readFile("data/axis2/products.json", "utf8")).find((p) => p.id === PRODUCT);
const shot = product.shots[0];
if (!existsSync(shot.photo)) fail(`Missing photo ${shot.photo}.`);
const prompt = `${shot.prompt.trim()} ${MOTION}`;
const jobs = Object.keys(MODELS).flatMap((model) => Array.from({ length: RUNS }, (_, i) => ({ model, n: i + 1, out: path.join(OUT, model, `run-${String(i + 1).padStart(2, "0")}.mp4`) })));

if (args.report) {
  await report();
  process.exit(0);
}

const rows = await readLog(LOG);
const mine = rows.filter((r) => r.id.startsWith("A10-"));
const marks = (j) => [`model=${j.model}`, `run=${j.n}`];
const used = (j) => (args["after-fix"] ? 0 : failedBefore(mine, "repeat-image-to-video", ...marks(j)));
const todo = jobs.filter((j) => !existsSync(j.out) && used(j) < 1);
const expected = todo.reduce((n, j) => n + MODELS[j.model].price, 0);
const before = mine.reduce((n, r) => n + (Number(r.cost_usd) || 0), 0);

const state = existsSync(STATE) ? JSON.parse(await readFile(STATE, "utf8")) : { batch: new Date().toISOString().replace(/[-:T]/g, "").slice(0, 12), runs: [] };
console.log(`Batch ${state.batch}${state.runs.length ? ` (resuming, run ${state.runs.length + 1})` : ""}${MOCK ? " (MOCK: nothing is generated or spent)" : ""}`);
console.log(`${todo.length} of ${jobs.length} runs to make. Photo: ${shot.photo}\nPrompt: ${prompt}`);
for (const [k, m] of Object.entries(MODELS)) console.log(`  ${k}: ${todo.filter((j) => j.model === k).length} run(s), ${FAL_VIDEO_MODELS[k].image} ${JSON.stringify(m.settings)}, about $${m.price} each`);
if (!MOCK) console.log(`Expected cost: about $${expected.toFixed(2)}. Already logged for Axis 10: $${before.toFixed(2)}.`);
if (args["dry-run"]) process.exit(0);
const LIMIT = Number(args.budget);
if (!MOCK && !(LIMIT > 0)) fail("A real run needs --budget <USD>, the Axis 10 spend that must not be passed.");
if (!MOCK && before + expected > LIMIT) fail(`This could take Axis 10 spend to about $${(before + expected).toFixed(2)}, above $${LIMIT}.`);
if (!MOCK && !process.env.FAL_KEY) fail("FAL_KEY is not set.");

await mkdir(OUT, { recursive: true });
const thisRun = { started_utc: new Date().toISOString() };
state.runs.push(thisRun);
const saveState = () => writeFile(STATE, JSON.stringify(state, null, 2) + "\n");
await saveState();

const log = await logger(LOG, 10);
const spend = budget(MOCK ? Infinity : LIMIT, before);
const rel = (f) => path.relative(ROOT, path.resolve(f));

// The three models run side by side; each makes its runs one after another.
await Promise.all(
  Object.keys(MODELS).map(async (key) => {
    const spec = MODELS[key];
    const endpoint = FAL_VIDEO_MODELS[key].image;
    for (const j of jobs.filter((x) => x.model === key)) {
      await step({
        log,
        batch: state.batch,
        attempts: 1,
        used: used(j),
        approach: "repeat-image-to-video",
        model: `fal:${key}`,
        settings: `product=${PRODUCT}; model=${key}; run=${j.n}; endpoint=${endpoint}; settings=${JSON.stringify(spec.settings)}; prompt="${prompt}"${args["after-fix"] ? `; after_fix="${args["after-fix"]}"` : ""}`,
        input: shot.photo,
        out: j.out,
        free: MOCK,
        label: `${key} run ${j.n}`,
        job: async () => {
          if (MOCK) {
            if (Math.random() < Number(args["mock-fail"] ?? 0)) throw new Error("simulated failure");
            return run("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=480x480:rate=24:duration=3", "-pix_fmt", "yuv420p", j.out]);
          }
          const body = async () => ({ prompt, image_url: await dataUri(shot.photo), ...spec.settings });
          const { result, done } = await queued(endpoint, body, j.out, () => spend(spec.price));
          if (!result.video?.url) throw new Error("fal finished without a video file.");
          await download(result.video.url, j.out);
          await done();
        },
      });
    }
  }),
);

thisRun.finished_utc = new Date().toISOString();
await saveState();
if (!MOCK && !args["no-fill"] && (await readLog(LOG)).some((r) => r.prompt_and_settings.includes(`batch=${state.batch}`) && r.cost_usd === "" && r.status === "completed")) await fillAfterRun(LOG, 10, { onlyBatch: state.batch, billedAs: BILLED_AS });
await report();
console.log(`Outputs: ${rel(OUT)}`);

/** Figures for part A, read from the log and the files. */
async function report() {
  const rows = (await readLog(LOG)).filter((r) => r.id.startsWith("A10-"));
  if (!rows.length) return console.log("Nothing has been run yet.");
  const median = (xs) => (xs.length ? (xs[Math.floor((xs.length - 1) / 2)] + xs[Math.ceil((xs.length - 1) / 2)]) / 2 : NaN);
  console.log("\nmodel     runs  failed  time s (low / median / high)  length s  cost");
  for (const key of Object.keys(MODELS)) {
    const m = rows.filter((r) => r.prompt_and_settings.includes(`model=${key};`));
    const ok = m.filter((r) => r.status === "completed" && existsSync(r.output_file));
    const times = ok.map((r) => Number(r.time_s)).sort((a, b) => a - b);
    const lengths = [];
    for (const r of ok) lengths.push(await seconds(r.output_file));
    const blank = m.filter((r) => r.cost_usd === "").length;
    console.log(`${key.padEnd(10)}${String(m.length).padEnd(6)}${String(m.filter((r) => r.status === "failed").length).padEnd(8)}${times.length ? `${times[0]} / ${median(times)} / ${times.at(-1)}` : "-"}`.padEnd(54) + `${lengths.length ? (lengths.reduce((a, b) => a + b, 0) / lengths.length).toFixed(2) : "-"}      $${m.reduce((n, r) => n + (Number(r.cost_usd) || 0), 0).toFixed(3)}${blank ? ` (${blank} blank)` : ""}`);
  }
}
