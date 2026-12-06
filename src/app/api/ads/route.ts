import { randomUUID } from "node:crypto";
import { appendFile, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { NextResponse } from "next/server";
import { z } from "zod";
import { jsonError } from "@/lib/api";
import { buildAiAd, buildClassicAd } from "@/lib/ads/assemble";
import { falCost } from "@/lib/ads/cost";
import { isStudy, studyKeep, studyLog, studyRefusal, STUDY_PRICE, STUDY_VOICE } from "@/lib/ads/study";
import { synthesizeVoice, TTS_MODELS } from "@/lib/ads/tts";
import { FAL_VIDEO_MODELS } from "@/lib/providers/fal-models";
import { createAdminClient } from "@/lib/supabase/admin";
import { getUser } from "@/lib/supabase/server";
import type { VideoRow } from "@/lib/types";
import { VIDEO_COLUMNS } from "@/lib/videos";

export const runtime = "nodejs";
export const maxDuration = 300;

const schema = z.object({
  name: z.string().trim().min(1).max(120),
  hook: z.string().trim().max(120),
  cta: z.string().trim().max(80),
  aspectRatio: z.enum(["9:16", "16:9"]),
  /** Optional spoken line. The same voice-over and music go on both ads, so only the visuals differ. */
  voiceover: z.object({ text: z.string().trim().min(1).max(400), language: z.enum(["fr", "en"]) }).nullish(),
  shots: z
    .array(z.object({ videoId: z.string().uuid(), imagePath: z.string().max(512) }))
    .min(1)
    .max(3),
  /** Merchant test only: the participant code. */
  participant: z.string().max(4).optional(),
});

const LOG = path.join(process.cwd(), "data", "test-log.csv");
/** One royalty-free track, used identically in both ads. Source and licence go in MUSIC_NOTE and are written to the log. */
const MUSIC = path.resolve(process.cwd(), process.env.MUSIC_FILE || "assets/music/track.mp3");
const LOG_HEADER =
  "id,datetime_utc,axis,approach,model,prompt_and_settings,input,output_file,time_s,cost_usd,status,score\n";

const csv = (v: string | number | null | undefined) => `"${String(v ?? "").replace(/"/g, '""')}"`;

/** One line per output, written at the time it happens. Cost comes from fal's usage API; it stays empty if that can't be read. */
async function logRows(rows: (string | number | null)[][]) {
  await mkdir(path.dirname(LOG), { recursive: true });
  const exists = await stat(LOG).then(() => true, () => false);
  const body = rows.map((r) => r.map(csv).join(",")).join("\n") + "\n";
  await appendFile(LOG, (exists ? "" : LOG_HEADER) + body);
}

/**
 * Builds the two ads from finished clips: the AI version (the generated clips)
 * and the classic version (the same photos as a plain slideshow).
 */
export async function POST(request: Request) {
  const { supabase, user } = await getUser();
  if (!user) return jsonError("Please sign in.", 401);

  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError(parsed.error.issues[0]?.message ?? "Invalid request.", 400);
  const { name, hook, cta, aspectRatio, shots, voiceover, participant } = parsed.data;
  const study = isStudy();
  if (study) {
    const refusal = await studyRefusal(user.email, participant, STUDY_PRICE.voice);
    if (refusal) return jsonError(refusal, 403);
  }

  if (shots.some((s) => !s.imagePath.startsWith(`${user.id}/`))) {
    return jsonError("One of those photos doesn't belong to your account.", 403);
  }

  // RLS means only the user's own rows come back.
  const { data: rows } = await supabase
    .from("videos")
    .select(VIDEO_COLUMNS)
    .in("id", shots.map((s) => s.videoId))
    .returns<VideoRow[]>();
  const byId = new Map((rows ?? []).map((r) => [r.id, r]));
  const clips = shots.map((s) => byId.get(s.videoId));
  if (clips.some((c) => !c)) return jsonError("One of the clips wasn't found.", 404);
  if (clips.some((c) => c!.status !== "completed")) return jsonError("Some clips aren't finished yet.", 409);

  const started = Date.now();
  const adId = randomUUID().slice(0, 8);
  const dir = await mkdtemp(path.join(tmpdir(), "ad-"));

  async function fetchShots() {
    const clipFiles: string[] = [];
    const imageFiles: string[] = [];
    for (const [i, shot] of shots.entries()) {
      const row = clips[i]!;
      const source = row.video_path
        ? (await supabase.storage.from("videos").createSignedUrl(row.video_path, 300)).data?.signedUrl
        : row.remote_video_url;
      if (!source) throw new Error("A clip has no downloadable file.");
      const res = await fetch(source, { cache: "no-store" });
      if (!res.ok) throw new Error(`Could not download a clip (${res.status}).`);
      const clipFile = path.join(dir, `clip-${i}.mp4`);
      await writeFile(clipFile, Buffer.from(await res.arrayBuffer()));
      clipFiles.push(clipFile);

      const { data: img, error } = await supabase.storage.from("inputs").download(shot.imagePath);
      if (error || !img) throw new Error("Could not read one of your photos.");
      const imgFile = path.join(dir, `photo-${i}${path.extname(shot.imagePath) || ".jpg"}`);
      await writeFile(imgFile, Buffer.from(await img.arrayBuffer()));
      imageFiles.push(imgFile);
    }
    return { clipFiles, imageFiles };
  }

  async function upload(file: string, key: string) {
    const dest = `${user!.id}/ads/${adId}-${key}.mp4`;
    const { error } = await createAdminClient()
      .storage.from("videos")
      .upload(dest, await readFile(file), { contentType: "video/mp4", upsert: true });
    if (error) throw error;
    const signed = await supabase.storage.from("videos").createSignedUrl(dest, 60 * 60 * 6);
    if (!signed.data) throw new Error("Could not create a link for the finished ad.");
    return { path: dest, url: signed.data.signedUrl };
  }

  /** The merchant test makes the AI ad only, with the test's fixed voice, and logs it as Axis 9. */
  async function buildStudyAd() {
    const who = `participant=${participant}; ad=${adId}`;
    let step = "ad";
    try {
      const { clipFiles } = await fetchShots();
      let voiceFile: string | undefined;
      if (voiceover) {
        step = "voice";
        const at = new Date().toISOString();
        const voice = await synthesizeVoice({ ...voiceover, service: STUDY_VOICE });
        voiceFile = await studyKeep(participant!, `voice-${adId}.mp3`, voice.file);
        await studyLog({ approach: `tts-${voiceover.language}-${STUDY_VOICE}`, model: voice.model, settings: `${who}; endpoint=${voice.model}; chars=${voiceover.text.length}; text="${voiceover.text}"`, input: name, output: voiceFile, seconds: voice.seconds, at, status: "completed" });
      }
      step = "ad";
      const music = (await stat(MUSIC).then(() => true, () => false)) ? MUSIC : undefined;
      const out = path.join(dir, "ai.mp4");
      await buildAiAd({ dir, clips: clipFiles, format: aspectRatio, captions: { hook, cta }, audio: voiceFile, music, out });
      const kept = await studyKeep(participant!, `ad-${adId}.mp4`, await readFile(out));
      const ai = await upload(out, "ai");
      await studyLog({ approach: "merchant-ad-assembly", model: "ffmpeg", settings: `${who}; format=${aspectRatio}; shots=${shots.length}; clips=${shots.map((s) => s.videoId).join(" ")}; name="${name}"; hook="${hook}"; cta="${cta}"; music=${music ? path.basename(music) : "none"}`, input: name, output: kept, seconds: Math.round((Date.now() - started) / 100) / 10, cost: 0, status: "completed" });
      return NextResponse.json({ adId, ai: ai.url, classic: null }, { status: 201 });
    } catch (err) {
      console.error("[axis9] assembly failed", err);
      const model = step === "voice" ? TTS_MODELS[STUDY_VOICE] : "ffmpeg";
      await studyLog({ approach: step === "voice" ? `tts-failed-${STUDY_VOICE}` : "merchant-ad-assembly", model, settings: `${who}; error="${String((err as Error).message).slice(0, 200)}"`, input: name, status: "failed" }).catch(() => {});
      return jsonError(err instanceof Error ? err.message : "Could not build the ad.", 500);
    }
  }

  if (study) {
    try {
      return await buildStudyAd();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  try {
    // Fetch the finished clips and the original photos.
    const { clipFiles, imageFiles } = await fetchShots();

    let voiceFile: string | undefined;
    let voiceLog: (string | number | null)[] | null = null;
    let voiceStart: Date | null = null;
    if (voiceover) {
      voiceStart = new Date(Date.now() - 60_000);
      const voice = await synthesizeVoice(voiceover);
      voiceFile = path.join(dir, "voice.mp3");
      await writeFile(voiceFile, voice.file);
      voiceLog = [`${adId}-voice`, new Date().toISOString(), 2, `tts-${voiceover.language}`, voice.model, `text="${voiceover.text}"`, name, "", voice.seconds, "", "completed", ""];
    }

    const music = (await stat(MUSIC).then(() => true, () => false)) ? MUSIC : undefined;
    const captions = { hook, cta };
    const aiOut = path.join(dir, "ai.mp4");
    const classicOut = path.join(dir, "classic.mp4");
    await buildAiAd({ dir, clips: clipFiles, format: aspectRatio, captions, audio: voiceFile, music, out: aiOut });
    await buildClassicAd({ dir, images: imageFiles, format: aspectRatio, captions, audio: voiceFile, music, out: classicOut });

    const [ai, classic] = await Promise.all([upload(aiOut, "ai"), upload(classicOut, "classic")]);

    const seconds = Math.round((Date.now() - started) / 100) / 10;
    const settings = `format=${aspectRatio}; shots=${shots.length}; hook="${hook}"; cta="${cta}"; music=${music ? path.basename(music) : "none"}`;
    const clipSeconds = (r: VideoRow) =>
      r.completed_at ? Math.round((new Date(r.completed_at).getTime() - new Date(r.created_at).getTime()) / 100) / 10 : "";

    // Real spend from fal's usage API. All shots of one ad use the same model,
    // so the endpoint's spend since the first clip started is split evenly.
    const modelKey = clips[0]!.provider.split(":")[1] as keyof typeof FAL_VIDEO_MODELS | undefined;
    const endpoint = modelKey && FAL_VIDEO_MODELS[modelKey]?.image;
    const firstStart = new Date(Math.min(...clips.map((c) => new Date(c!.created_at).getTime())) - 60_000);
    const clipTotal = endpoint ? await falCost(endpoint, firstStart, new Date(Date.now() + 60_000)) : null;
    const clipCost = clipTotal === null ? "" : Math.round((clipTotal / clips.length) * 10000) / 10000;
    const voiceCost =
      voiceLog && voiceStart
        ? await falCost(TTS_MODELS[(process.env.FAL_TTS_SERVICE as keyof typeof TTS_MODELS) || "elevenlabs"], voiceStart, new Date(Date.now() + 60_000))
        : null;
    if (voiceLog && voiceCost !== null) voiceLog[9] = voiceCost;
    // Everything paid to make the AI ad; unknown if either charge couldn't be read.
    const aiTotal =
      clipTotal === null || (voiceLog && voiceCost === null) ? null : Math.round((clipTotal + (voiceCost ?? 0)) * 10000) / 10000;

    await logRows([
      ...clips.map((c, i) => [
        `${adId}-clip${i + 1}`,
        c!.created_at,
        2,
        "image-to-video",
        c!.provider,
        c!.prompt,
        shots[i].imagePath,
        c!.video_path ?? "",
        clipSeconds(c!),
        clipCost,
        c!.status,
        "",
      ]),
      ...(voiceLog ? [voiceLog] : []),
      ...(music
        ? [[`${adId}-music`, new Date().toISOString(), 2, "music", "royalty-free track", process.env.MUSIC_NOTE || path.basename(music), name, "", "", 0, "completed", ""]]
        : []),
      // Assembly runs on this machine: no provider charge. What the finished ad cost to make
      // (clips + voice) is in its settings text, so summing the cost column never counts it twice.
      [`${adId}-ai`, new Date().toISOString(), 2, "ai-ad-assembly", "ffmpeg", `${settings}; ad_total_cost_usd=${aiTotal ?? "unknown"}`, name, ai.path, seconds, 0, "completed", ""],
      [`${adId}-classic`, new Date().toISOString(), 2, "classic-slideshow", "ffmpeg", `${settings}; ad_total_cost_usd=0`, name, classic.path, seconds, 0, "completed", ""],
    ]);

    return NextResponse.json({ adId, ai: ai.url, classic: classic.url }, { status: 201 });
  } catch (err) {
    console.error("[ads] assembly failed", err);
    await logRows([[`${adId}-fail`, new Date().toISOString(), 2, "ad-assembly", "ffmpeg", name, "", "", "", "", "failed", ""]]).catch(() => {});
    return jsonError(err instanceof Error ? err.message : "Could not build the ads.", 500);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
