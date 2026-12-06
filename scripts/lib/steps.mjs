// Shared by the Axis 6 and 7 runners: one generation step with automatic retries, one log line per attempt,
// a record of jobs fal has accepted (so nothing is paid for twice), a spending limit and cost filling.
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { falUsage } from "../../src/lib/ads/cost.ts";
import { falSubmit, falWait, readLog, run, writeLog } from "./fal-run.mjs";

const rel = (f) => path.relative(process.cwd(), path.resolve(f));

export function fail(msg) {
  console.error(`Error: ${msg}`);
  process.exit(1);
}

export const seconds = async (f) => Number((await run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f])).trim());

/** Runs a fal queue job. The accepted job is noted beside the output until its file is safely on disk. */
export async function queued(endpoint, body, out, onSubmit) {
  const note = `${out}.job.json`;
  let url;
  if (existsSync(note)) url = JSON.parse(await readFile(note, "utf8")).response_url;
  else {
    onSubmit?.();
    url = await falSubmit(endpoint, await body());
    await writeFile(note, JSON.stringify({ endpoint, response_url: url, submitted_utc: new Date().toISOString() }));
  }
  try {
    return { result: await falWait(url), done: () => rm(note, { force: true }) };
  } catch (err) {
    if (err.final) await rm(note, { force: true });
    throw err;
  }
}

/** Keeps logged spend plus everything sent in this run under the limit. Retries count. */
export function budget(limit, before) {
  let committed = before;
  return (price) => {
    if (committed + price > limit) throw Object.assign(new Error(`budget limit of $${limit} reached`), { stop: true });
    committed += price;
  };
}

/** Failed attempts already logged for one step, so that running a command again never grants extra tries. */
export function failedBefore(rows, approach, ...marks) {
  const last = (r) => r.approach === approach && marks.every((m) => `${r.prompt_and_settings};`.includes(`${m};`));
  const mine = rows.filter(last);
  // Attempts made before a fix to the runner (noted with after_fix) no longer count.
  const from = mine.findLastIndex((r) => r.prompt_and_settings.includes("after_fix="));
  return mine.slice(Math.max(0, from)).filter((r) => r.status === "failed").length;
}

/** Runs `job` until `attempts` tries are used up (including `used` earlier ones), logging each. True once the output exists. */
export async function step({ log, batch, approach, model, settings, input, out, label, attempts, used = 0, job, free, wait = 5000 }) {
  if (existsSync(out)) return true;
  if (used >= attempts) {
    console.log(`  ${label}: not retried, its ${attempts} attempts are used up.`);
    return false;
  }
  await mkdir(path.dirname(out), { recursive: true });
  for (let attempt = used + 1; attempt <= attempts; attempt++) {
    const t0 = Date.now();
    const datetime_utc = new Date().toISOString();
    let error;
    try {
      await job();
    } catch (err) {
      error = err;
    }
    if (error?.stop) {
      console.log(`  ${label}: not sent, ${error.message}.`);
      return false;
    }
    await log({
      datetime_utc,
      approach,
      model,
      prompt_and_settings: `${settings}; attempt=${attempt}; batch=${batch}${error ? `; error="${String(error.message).replace(/\s+/g, " ").slice(0, 200)}"` : ""}`,
      input,
      output_file: error ? "" : rel(out),
      time_s: Math.round((Date.now() - t0) / 100) / 10,
      status: error ? "failed" : "completed",
      ...(free && { cost_usd: 0 }),
    });
    if (!error) {
      console.log(`  ${label} done (${Math.round((Date.now() - t0) / 1000)} s${attempt > 1 ? `, attempt ${attempt}` : ""})`);
      return true;
    }
    console.log(`  FAILED ${label}, attempt ${attempt} of ${attempts}: ${error.message}`);
    if (attempt < attempts) await new Promise((r) => setTimeout(r, wait * attempt));
  }
  return false;
}

/** What a finished row should account for in fal's own billing unit. Null when it can't be worked out. */
async function quantity(row, unit) {
  const u = unit.toLowerCase();
  if (u.startsWith("image")) return 1;
  if (u.includes("character")) return Number(/chars=(\d+)/.exec(row.prompt_and_settings)?.[1] ?? NaN) / 1000;
  if (u.includes("token")) {
    const info = await run("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height,nb_frames", "-of", "csv=p=0", row.output_file]);
    const [w, h, frames] = info.trim().split(",").map(Number);
    return (w * h * frames) / 1024 / 1_000_000;
  }
  // Seconds, or "units" that fal prices per second of video.
  return seconds(row.output_file);
}

/**
 * Fills blank cost cells from fal's usage API. A batch's spend on an endpoint is shared over its completed
 * rows only if the quantity fal billed matches what those rows account for; otherwise it is left blank and
 * reported, to be checked by hand. Returns the number of groups still unfilled.
 */
export async function fillCosts(file, axis, { onlyBatch, billedAs = {}, billedUnits = {} } = {}) {
  const rows = await readLog(file);
  const groups = new Map();
  for (const r of rows) {
    const endpoint = /endpoint=([^;]+);/.exec(r.prompt_and_settings)?.[1];
    const batch = /batch=(\d+)/.exec(r.prompt_and_settings)?.[1];
    if (!r.id.startsWith(`A${axis}-`) || !endpoint || !batch || (onlyBatch && batch !== onlyBatch) || r.cost_usd !== "" || r.status !== "completed") continue;
    const k = `${batch}|${endpoint}`;
    if (!groups.has(k)) groups.set(k, { endpoint: billedAs[endpoint] ?? endpoint, rows: [] });
    groups.get(k).rows.push(r);
  }
  let pending = 0;
  let filled = 0;
  for (const [k, g] of groups) {
    const starts = g.rows.map((r) => Date.parse(r.datetime_utc));
    const ends = g.rows.map((r, i) => starts[i] + Number(r.time_s || 0) * 1000);
    const usage = await falUsage(g.endpoint, new Date(Math.min(...starts) - 60_000), new Date(Math.max(...ends) + 180_000));
    await new Promise((r) => setTimeout(r, 2000));
    if (!usage) {
      console.log(`  ${k}: no charge posted yet.`);
      pending++;
      continue;
    }
    const weights = [];
    // Some models count units their own way (see the runner): `billedUnits` gives what one row should account for.
    for (const r of g.rows) weights.push(billedUnits[g.endpoint] ? await billedUnits[g.endpoint](r) : await quantity(r, usage.unit));
    const total = weights.reduce((a, b) => a + b, 0);
    // Video is sometimes billed in whole seconds, rounded up.
    const rounded = weights.reduce((a, b) => a + Math.ceil(b), 0);
    const close = (x) => Math.abs(usage.quantity - x) <= Math.max(0.001, x * 0.03);
    const perSecond = !/image|character|token/i.test(usage.unit);
    if (!(close(total) || (perSecond && close(rounded)))) {
      console.log(`  ${k}: NOT FILLED. fal billed ${usage.quantity} ${usage.unit} ($${usage.cost}); these ${g.rows.length} row(s) account for ${total.toFixed(4)}.`);
      pending++;
      continue;
    }
    g.rows.forEach((r, i) => (r.cost_usd = String(Math.round(((usage.cost * weights[i]) / total) * 1_000_000) / 1_000_000)));
    filled++;
    console.log(`  ${k}: $${usage.cost} (${usage.quantity} ${usage.unit}) shared over ${g.rows.length} row(s)`);
  }
  if (filled) await writeLog(file, rows);
  return pending;
}

export async function fillAfterRun(file, axis, options) {
  for (let attempt = 1; attempt <= 4; attempt++) {
    console.log(`Reading costs from fal (attempt ${attempt} of 4)...`);
    await new Promise((r) => setTimeout(r, attempt === 1 ? 90_000 : 60_000));
    if ((await fillCosts(file, axis, options)) === 0) return;
  }
  console.log(`Some costs are still blank. Run "npm run axis${axis} -- --fill-costs" later.`);
}
