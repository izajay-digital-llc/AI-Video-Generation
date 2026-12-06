import "server-only";
import { spawn } from "node:child_process";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { createElement } from "react";
import { ImageResponse } from "next/og.js";

export type AdFormat = "9:16" | "16:9" | "1:1";

const SIZES: Record<AdFormat, { w: number; h: number }> = {
  "9:16": { w: 720, h: 1280 },
  "16:9": { w: 1280, h: 720 },
  "1:1": { w: 720, h: 720 },
};

/** Total ad length. The brief asks for finished ads of 6–8 s. */
export const TARGET_SECONDS = 7;
/** Longest clip we use from one shot: Hailuo returns 6 s, the others ~5 s (a shorter clip is simply cut shorter). */
const MAX_CLIP_SECONDS = 6;
const FADE = 0.25;

function run(cmd: string, args: string[]) {
  return new Promise<void>((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: ["ignore", "ignore", "pipe"] });
    let err = "";
    p.stderr.on("data", (d) => (err = (err + d).slice(-4000)));
    p.on("error", (e) =>
      reject(
        (e as NodeJS.ErrnoException).code === "ENOENT"
          ? new Error("ffmpeg is not installed on this machine. Run: brew install ffmpeg")
          : e,
      ),
    );
    p.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg failed: ${err.trim().split("\n").slice(-6).join("\n")}`))));
  });
}

export type Captions = { hook: string; cta: string };

type CaptionLayer = { file: string; from: number; to: number };

/**
 * Captions are rendered to transparent PNGs (no ffmpeg text filter or font
 * files needed, and no character in a product name can break a filter string).
 * Both ad versions get identical captions, so the only difference a viewer can
 * notice is the motion.
 */
async function captionLayers(dir: string, caps: Captions, total: number, size: { w: number; h: number }) {
  const split = total * 0.6;
  const items = [
    { text: caps.hook, from: 0.3, to: split },
    { text: caps.cta, from: split, to: total },
  ].filter((i) => i.text.trim());

  // Square and landscape frames have no spare band under the picture, so captions are smaller, wider and
  // lower there to cover less of the product. The 9:16 look is unchanged.
  const tall = size.h > size.w;
  const style = tall
    ? { font: 0.058, maxWidth: "88%", padding: "14px 24px", bottom: 0.04 }
    : { font: 0.04, maxWidth: "94%", padding: "8px 16px", bottom: 0.025 };

  const layers: CaptionLayer[] = [];
  for (const [i, item] of items.entries()) {
    const image = new ImageResponse(
      createElement(
        "div",
        {
          style: {
            width: "100%",
            height: "100%",
            display: "flex",
            alignItems: "flex-end",
            justifyContent: "center",
            paddingBottom: Math.round(size.h * style.bottom),
          },
        },
        createElement(
          "div",
          {
            style: {
              display: "flex",
              maxWidth: style.maxWidth,
              padding: style.padding,
              borderRadius: 14,
              background: "rgba(0,0,0,0.55)",
              color: "#fff",
              fontSize: Math.round(Math.min(size.w, size.h) * style.font),
              fontWeight: 700,
              lineHeight: 1.2,
              textAlign: "center",
            },
          },
          item.text.trim(),
        ),
      ),
      { width: size.w, height: size.h },
    );
    const file = path.join(dir, `caption-${i}.png`);
    await writeFile(file, Buffer.from(await image.arrayBuffer()));
    layers.push({ file, from: item.from, to: item.to });
  }
  return layers;
}

/** Chains one overlay per caption onto `last`; caption inputs start at `firstInput`. */
function overlayChain(layers: CaptionLayer[], firstInput: number, last: string) {
  const parts: string[] = [];
  let label = last;
  layers.forEach((l, i) => {
    const out = `o${i}`;
    parts.push(
      `[${label}][${firstInput + i}:v]overlay=0:0:format=auto:enable='between(t,${l.from.toFixed(2)},${l.to.toFixed(2)})'[${out}]`,
    );
    label = out;
  });
  return { parts, label };
}

/**
 * Fits the whole picture inside the frame (nothing is cropped away) and fills
 * the leftover space with a blurred, enlarged copy of the same picture. Square
 * product photos would otherwise lose the sides of the product in 9:16.
 * `src` is the input label, `out` the output label.
 */
const fit = (src: string, out: string, w: number, h: number) =>
  `[${src}]split[${out}a][${out}b];` +
  `[${out}a]scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},boxblur=30:3[${out}bg];` +
  `[${out}b]scale=${w}:${h}:force_original_aspect_ratio=decrease[${out}fg];` +
  `[${out}bg][${out}fg]overlay=(W-w)/2:(H-h)/2,setsar=1,fps=30,format=yuv420p[${out}]`;

const VIDEO_ENCODE = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-movflags", "+faststart"];

/** Music sits well under the voice; with no voice it is the only sound. */
const MUSIC_VOLUME = { alone: 0.4, underVoice: 0.15 };
/** Both ads end at the same loudness (-16 LUFS, a common level for online video), whatever the mix. */
const LOUDNESS = "loudnorm=I=-16:TP=-1.5:LRA=11,aresample=48000";
const MUSIC_FADE_OUT = 0.8;

/**
 * Audio graph for the optional voice-over and music tracks (input indexes into
 * the ffmpeg command). Returns the filter parts and the output label, or null
 * when the ad is silent. Both are cut to the ad length; music fades out at the end.
 */
function audioGraph(total: number, voice: number | null, music: number | null) {
  const music_ = (vol: number) =>
    `[${music}:a]atrim=0:${total.toFixed(2)},asetpts=PTS-STARTPTS,volume=${vol},afade=t=out:st=${Math.max(0, total - MUSIC_FADE_OUT).toFixed(2)}:d=${MUSIC_FADE_OUT}`;
  const voice_ = `[${voice}:a]apad,atrim=0:${total.toFixed(2)},asetpts=PTS-STARTPTS`;
  if (voice !== null && music !== null) {
    return {
      parts: [`${voice_}[vo]`, `${music_(MUSIC_VOLUME.underVoice)}[mu]`, `[vo][mu]amix=inputs=2:duration=first:normalize=0,${LOUDNESS}[aout]`],
      label: "aout",
    };
  }
  if (voice !== null) return { parts: [`${voice_},${LOUDNESS}[aout]`], label: "aout" };
  if (music !== null) return { parts: [`${music_(MUSIC_VOLUME.alone)},${LOUDNESS}[aout]`], label: "aout" };
  return null;
}

/** Silent unless an audio graph is given. */
function encodeArgs(audioLabel: string | null) {
  return audioLabel === null
    ? ["-an", ...VIDEO_ENCODE]
    : ["-map", `[${audioLabel}]`, "-c:a", "aac", "-b:a", "128k", ...VIDEO_ENCODE];
}

export function plan(shots: number) {
  const total = Math.min(TARGET_SECONDS, shots * MAX_CLIP_SECONDS);
  return { total, perShot: total / shots };
}

/** AI ad: the generated clips, trimmed and joined with the captions. */
export async function buildAiAd(opts: {
  dir: string;
  clips: string[];
  format: AdFormat;
  captions: Captions;
  /** Optional voice-over (any format ffmpeg reads). */
  audio?: string;
  /** Optional music track, looped or cut to the ad length. */
  music?: string;
  out: string;
}) {
  const size = SIZES[opts.format];
  const { total, perShot } = plan(opts.clips.length);
  const chains = opts.clips.flatMap((_, i) => [
    `[${i}:v]trim=duration=${perShot.toFixed(3)},setpts=PTS-STARTPTS[t${i}]`,
    fit(`t${i}`, `v${i}`, size.w, size.h),
  ]);
  const join = opts.clips.map((_, i) => `[v${i}]`).join("") + `concat=n=${opts.clips.length}:v=1:a=0[cat]`;
  const layers = await captionLayers(opts.dir, opts.captions, total, size);
  const { parts, label } = overlayChain(layers, opts.clips.length, "cat");
  const firstAudio = opts.clips.length + layers.length;
  const voiceIdx = opts.audio ? firstAudio : null;
  const musicIdx = opts.music ? firstAudio + (opts.audio ? 1 : 0) : null;
  const audio = audioGraph(total, voiceIdx, musicIdx);
  const graph = [...chains, join, ...parts, ...(audio?.parts ?? [])].join(";");

  await run("ffmpeg", [
    "-y",
    ...opts.clips.flatMap((c) => ["-i", c]),
    ...layers.flatMap((l) => ["-i", l.file]),
    ...(opts.audio ? ["-i", opts.audio] : []),
    ...(opts.music ? ["-stream_loop", "-1", "-i", opts.music] : []),
    "-filter_complex",
    graph,
    "-map",
    `[${label}]`,
    "-t",
    total.toFixed(2),
    ...encodeArgs(audio?.label ?? null),
    opts.out,
  ]);
}

/**
 * Classic ad: the same photos as a plain slideshow with short crossfades.
 * No camera motion and no AI, same length, same captions.
 */
export async function buildClassicAd(opts: {
  dir: string;
  images: string[];
  format: AdFormat;
  captions: Captions;
  /** Optional voice-over (the same file as in the AI ad). */
  audio?: string;
  /** Optional music track (the same one as in the AI ad). */
  music?: string;
  out: string;
}) {
  const size = SIZES[opts.format];
  const n = opts.images.length;
  const { total, perShot } = plan(n);
  // With crossfades, each still must be long enough to cover its overlap.
  const stillLen = perShot + (n > 1 ? FADE : 0);

  const chains = opts.images.map((_, i) => fit(`${i}:v`, `s${i}`, size.w, size.h));
  let last = "s0";
  const xf: string[] = [];
  for (let i = 1; i < n; i++) {
    const offset = (perShot * i - FADE).toFixed(3);
    xf.push(`[${last}][s${i}]xfade=transition=fade:duration=${FADE}:offset=${offset}[x${i}]`);
    last = `x${i}`;
  }
  const layers = await captionLayers(opts.dir, opts.captions, total, size);
  const { parts, label } = overlayChain(layers, n, last);
  const voiceIdx = opts.audio ? n + layers.length : null;
  const musicIdx = opts.music ? n + layers.length + (opts.audio ? 1 : 0) : null;
  const audio = audioGraph(total, voiceIdx, musicIdx);
  const graph = [...chains, ...xf, ...parts, ...(audio?.parts ?? [])].join(";");

  await run("ffmpeg", [
    "-y",
    ...opts.images.flatMap((img) => ["-loop", "1", "-framerate", "30", "-t", stillLen.toFixed(3), "-i", img]),
    ...layers.flatMap((l) => ["-i", l.file]),
    ...(opts.audio ? ["-i", opts.audio] : []),
    ...(opts.music ? ["-stream_loop", "-1", "-i", opts.music] : []),
    "-filter_complex",
    graph,
    "-map",
    `[${label}]`,
    "-t",
    total.toFixed(2),
    ...encodeArgs(audio?.label ?? null),
    opts.out,
  ]);
}
