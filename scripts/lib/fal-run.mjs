// Shared helpers for the research runners: fal queue calls, the CSV test log and ffmpeg.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

export const HEADER = ["id", "datetime_utc", "axis", "approach", "model", "prompt_and_settings", "input", "output_file", "time_s", "cost_usd", "status", "score"];
export const csv = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;

export function parseCsv(text) {
  const out = [];
  let row = [];
  let cell = "";
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "\r" && !q) continue;
    if (q) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') {
        cell += '"';
        i++;
      } else q = false;
    } else if (c === '"') q = true;
    else if (c === ",") {
      row.push(cell);
      cell = "";
    } else if (c === "\n") {
      row.push(cell);
      out.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  if (cell || row.length) {
    row.push(cell);
    out.push(row);
  }
  return out;
}

/** The log as objects keyed by column name. */
export async function readLog(file) {
  if (!existsSync(file)) return [];
  const [head, ...rows] = parseCsv(await readFile(file, "utf8"));
  return rows.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ""])));
}

export async function writeLog(file, rows) {
  const lines = [HEADER, ...rows.map((r) => HEADER.map((h) => r[h]))];
  await writeFile(file, lines.map((r) => r.map(csv).join(",")).join("\n") + "\n");
}

/** Returns a function that appends one line per generation, numbering IDs A<axis>-NNN. */
export async function logger(file, axis) {
  const text = existsSync(file) ? await readFile(file, "utf8") : "";
  let n = Math.max(0, ...[...text.matchAll(new RegExp(`"A${axis}-(\\d+)"`, "g"))].map((m) => Number(m[1])));
  let queue = Promise.resolve();
  return (row) => {
    const r = { ...row, axis, id: `A${axis}-${String(++n).padStart(3, "0")}`, datetime_utc: row.datetime_utc ?? new Date().toISOString() };
    queue = queue.then(async () => {
      await mkdir(path.dirname(file), { recursive: true });
      await appendFile(file, (existsSync(file) ? "" : HEADER.map(csv).join(",") + "\n") + HEADER.map((h) => csv(r[h])).join(",") + "\n");
    });
    return queue.then(() => r.id);
  };
}

const QUEUE_HOST = "queue.fal.run";

/**
 * Retries reads after a dropped connection. Never used for submitting a job: a repeat could be billed twice.
 */
async function retry(fn, tries = 6) {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (err) {
      if (i >= tries) throw err;
      await new Promise((r) => setTimeout(r, i * 3000));
    }
  }
}

async function fal(url, init) {
  if (new URL(url).hostname !== QUEUE_HOST) throw new Error("Refusing to send the fal key to another host.");
  const res = await fetch(url, { ...init, headers: { Authorization: `Key ${process.env.FAL_KEY}`, "Content-Type": "application/json" } });
  if (res.ok) return res.json();
  const text = (await res.text().catch(() => "")).slice(0, 300);
  throw Object.assign(new Error(`fal error ${res.status}: ${text}`), { status: res.status });
}

/** Sends a job to fal's queue. Returns the address its status and result are read from. */
export async function falSubmit(endpoint, body) {
  const job = await fal(`https://${QUEUE_HOST}/${endpoint}`, { method: "POST", body: JSON.stringify(body) });
  return job.response_url;
}

/**
 * Waits for a submitted job. An error with `final: true` means fal ended the job without a result, so a new
 * job may be sent. Any other error leaves the job's fate unknown: wait on the same address again.
 */
export async function falWait(responseUrl) {
  const deadline = Date.now() + 25 * 60_000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 6000));
    const st = await retry(() => fal(`${responseUrl}/status`));
    if (st.status !== "COMPLETED") continue;
    if (st.error) throw Object.assign(new Error(String(st.error)), { final: true });
    try {
      return await retry(() => fal(responseUrl));
    } catch (err) {
      if (err.status >= 400 && err.status < 500 && err.status !== 429) err.final = true;
      throw err;
    }
  }
  throw new Error("Timed out after 25 minutes.");
}

/** Submits a job to fal's queue and waits for its result. */
export async function falRun(endpoint, body) {
  return falWait(await falSubmit(endpoint, body));
}

export async function download(url, file) {
  const data = await retry(async () => {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Download failed (${res.status}).`);
    return Buffer.from(await res.arrayBuffer());
  });
  await writeFile(file, data);
}

export async function dataUri(file) {
  const ext = path.extname(file).slice(1).toLowerCase();
  const mime = ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : "image/jpeg";
  return `data:${mime};base64,${(await readFile(file)).toString("base64")}`;
}

/**
 * Puts a file in the Client's fal storage and returns its link, for models that don't accept the file inside
 * the request. Same steps as fal's own client library.
 */
export async function falUpload(file, contentType) {
  const res = await fetch("https://rest.alpha.fal.ai/storage/upload/initiate?storage_type=fal-cdn-v3", {
    method: "POST",
    headers: { Authorization: `Key ${process.env.FAL_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ content_type: contentType, file_name: path.basename(file) }),
  });
  if (!res.ok) throw new Error(`fal storage refused the upload (${res.status}): ${(await res.text()).slice(0, 200)}`);
  const { upload_url, file_url } = await res.json();
  // The upload address is signed: the key is not sent to it.
  const put = await fetch(upload_url, { method: "PUT", headers: { "Content-Type": contentType }, body: await readFile(file) });
  if (!put.ok) throw new Error(`Upload to fal storage failed (${put.status}).`);
  return file_url;
}

export function run(cmd, argv) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, argv, { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    p.on("error", reject);
    p.on("close", (code) => (code === 0 ? resolve(out) : reject(new Error(`${cmd} failed: ${err.slice(-300)}`))));
  });
}

export async function pool(items, size, fn) {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (next < items.length) await fn(items[next++]);
    }),
  );
}

export function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith("--")) continue;
    const key = argv[i].slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("--")) out[key] = true;
    else {
      out[key] = next;
      i++;
    }
  }
  return out;
}
