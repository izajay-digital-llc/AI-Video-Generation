import "server-only";
import { existsSync } from "node:fs";
import { appendFile, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";

/**
 * Merchant test mode (Axis 9, docs/axis9-plan.md). Switched on with AXIS9_STUDY=1. In this mode:
 * one fixed video model, every generation (failures included) is logged as Axis 9 with the merchant's
 * code, inputs and outputs are kept on this computer, only listed accounts can generate, and spend
 * stops at a limit. Costs are left blank and filled afterwards (`npm run axis9 -- --fill-costs`),
 * because fal's billing can't separate merchants working at the same time.
 */
export const STUDY_CODES = ["M1", "M2", "M3", "M4", "M5", "M6", "M7", "M8", "R1", "R2", "R3", "R4"] as const;
export const STUDY_MODEL = "seedance";
/** Same image-to-video settings as the Axis 7 pipeline: the clip keeps the photo's shape. */
export const STUDY_OVERRIDES = { aspect_ratio: "auto" };
export const STUDY_VOICE = "minimax";
/** Expected USD, used only for the spending limit. */
export const STUDY_PRICE = { clip: 0.11, voice: 0.01 };

export const isStudy = () => process.env.AXIS9_STUDY === "1";
export const isStudyCode = (v: unknown): v is (typeof STUDY_CODES)[number] => (STUDY_CODES as readonly unknown[]).includes(v);

const root = () => path.resolve(/* turbopackIgnore: true */ process.cwd(), process.env.AXIS9_DIR || "data/axis9");
const logFile = () =>
  process.env.AXIS9_DIR ? path.join(root(), "test-log.csv") : path.resolve(/* turbopackIgnore: true */ process.cwd(), "data/test-log.csv");
/** Digits only: separates the rehearsal from the real session when costs are filled. */
export const studyBatch = () => (/^\d+$/.test(process.env.AXIS9_BATCH ?? "") ? process.env.AXIS9_BATCH! : "1");
export const studyDir = (code: string) => path.join(root(), "out", code);
const rel = (f: string) => path.relative(/* turbopackIgnore: true */ process.cwd(), f);

/** Why this account may not generate now, or null. `price` is what is about to be spent. */
export async function studyRefusal(email: string | undefined, code: unknown, price: number) {
  const allowed = (process.env.AXIS9_ACCOUNTS ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (!email || !allowed.includes(email.toLowerCase())) return "This account isn't part of the test.";
  if (!isStudyCode(code)) return "Choose your participant code on the Ads page first.";
  const limit = Number(process.env.AXIS9_BUDGET || 15);
  if ((await studySpend()) + price > limit) return "The spending limit for this test has been reached. Tell the facilitator.";
  return null;
}

/** Logged spend, with an expected price for rows not yet billed and for clips still running. */
export async function studySpend() {
  const text = await readFile(logFile(), "utf8").catch(() => "");
  let total = 0;
  for (const line of text.split("\n")) {
    if (!line.startsWith('"A9-')) continue;
    const cells = line.match(/"(?:[^"]|"")*"/g)?.map((c) => c.slice(1, -1)) ?? [];
    const [model, cost, status] = [cells[4], cells[9], cells[10]];
    if (cost) total += Number(cost) || 0;
    else if (status === "completed") total += model?.includes("minimax") ? STUDY_PRICE.voice : STUDY_PRICE.clip;
  }
  return total + (await pendingClips()).length * STUDY_PRICE.clip;
}

type Row = { approach: string; model: string; settings: string; input?: string; output?: string; seconds?: number | string; cost?: number | string; status: "completed" | "failed"; at?: string };

const csv = (v: unknown) => `"${String(v ?? "").replace(/[\r\n]+/g, " ").replace(/"/g, '""')}"`;
const HEADER = ["id", "datetime_utc", "axis", "approach", "model", "prompt_and_settings", "input", "output_file", "time_s", "cost_usd", "status", "score"];
let queue: Promise<unknown> = Promise.resolve();

/** Appends one line to the test log. Writes are queued so IDs stay unique; `once` skips an already logged item. */
export function studyLog(row: Row, once?: string): Promise<void> {
  const next = queue.then(async () => {
    const file = logFile();
    await mkdir(path.dirname(file), { recursive: true });
    const text = await readFile(file, "utf8").catch(() => "");
    if (once && text.includes(once)) return;
    const n = Math.max(0, ...[...text.matchAll(/"A9-(\d+)"/g)].map((m) => Number(m[1]))) + 1;
    const cells = [`A9-${String(n).padStart(3, "0")}`, row.at ?? new Date().toISOString(), 9, row.approach, row.model, `${row.settings}; batch=${studyBatch()}`, row.input, row.output ? rel(row.output) : "", row.seconds, row.cost, row.status, ""];
    await appendFile(file, (text ? "" : HEADER.map(csv).join(",") + "\n") + cells.map(csv).join(",") + "\n");
  });
  queue = next.catch((err) => console.error("[axis9] could not write the log", err));
  return next;
}

export type PendingClip = { videoId: string; code: string; settings: string; photo: string; at: string };

const pendingDir = () => path.join(root(), "pending");
export async function pendingClips(): Promise<PendingClip[]> {
  const names = await readdir(pendingDir()).catch(() => [] as string[]);
  return Promise.all(names.filter((n) => n.endsWith(".json")).map(async (n) => JSON.parse(await readFile(path.join(pendingDir(), n), "utf8"))));
}

/** Remembers a submitted clip until its result is logged. */
export async function studyClipStarted(clip: PendingClip) {
  await mkdir(pendingDir(), { recursive: true });
  await writeFile(path.join(pendingDir(), `${clip.videoId}.json`), JSON.stringify(clip) + "\n");
}

/** Saves a file under the merchant's folder and returns its path. */
export async function studyKeep(code: string, name: string, data: Buffer | Uint8Array) {
  const file = path.join(studyDir(code), name);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, data);
  return file;
}

/** Logs a clip once it has finished or failed. Does nothing for clips that weren't made in the test. */
export async function studyClipSettled(videoId: string, result: { videoUrl?: string; error?: string }) {
  const note = path.join(pendingDir(), `${videoId}.json`);
  if (!existsSync(note)) return;
  const clip = JSON.parse(await readFile(note, "utf8")) as PendingClip;
  let output: string | undefined;
  let missing = "";
  if (result.videoUrl) {
    try {
      const res = await fetch(result.videoUrl, { cache: "no-store" });
      if (!res.ok) throw new Error(`download failed (${res.status})`);
      output = await studyKeep(clip.code, `clip-${videoId}.mp4`, Buffer.from(await res.arrayBuffer()));
    } catch (err) {
      missing = `; file_not_saved="${String((err as Error).message).slice(0, 100)}"; url=${result.videoUrl}`;
    }
  }
  await studyLog(
    {
      approach: "merchant-image-to-video",
      model: `fal:${STUDY_MODEL}`,
      settings: `${clip.settings}; video=${videoId}${result.error ? `; error="${result.error.slice(0, 200)}"` : ""}${missing}`,
      input: clip.photo,
      output,
      at: clip.at,
      seconds: Math.round((Date.now() - Date.parse(clip.at)) / 100) / 10,
      status: result.videoUrl ? "completed" : "failed",
    },
    `video=${videoId}`,
  );
  await rm(note, { force: true });
}
