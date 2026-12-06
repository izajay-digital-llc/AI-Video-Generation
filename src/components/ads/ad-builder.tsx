"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Download, ImagePlus, Loader2, X } from "lucide-react";
import { toast } from "sonner";
import { AspectPicker } from "@/components/create/aspect-picker";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/input";
import { useVideos } from "@/hooks/use-videos";
import { createClient } from "@/lib/supabase/client";
import { ACCEPTED_IMAGE_TYPES, MAX_IMAGE_BYTES, type AspectRatio, type Video, type VideoModel } from "@/lib/types";

const MAX_PHOTOS = 3;
const DEFAULT_MOTION =
  "Camera stays in place, with only a very slow, slight push-in. No rotation, no orbit, no change of viewpoint. The product does not move or turn. Keep it exactly as in the photo: same shape, colours, edges and proportions. Soft studio lighting. No text, no new objects.";

type Photo = { file: File; previewUrl: string };
type Shot = { videoId: string; imagePath: string };
type Result = { adId: string; ai: string; classic: string | null };

/** Merchant test (Axis 9): codes given to participants; R codes are for rehearsals. */
const CODES = ["M1", "M2", "M3", "M4", "M5", "M6", "M7", "M8", "R1", "R2", "R3", "R4"];
type Step = "idle" | "uploading" | "generating" | "assembling" | "done";

export function AdBuilder({ userId, study = false }: { userId: string; study?: boolean }) {
  const [participant, setParticipant] = useState("");
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [name, setName] = useState("");
  const [hook, setHook] = useState("");
  const [cta, setCta] = useState("");
  const [model, setModel] = useState<VideoModel>(study ? "seedance" : "hailuo");
  const [voice, setVoice] = useState("");
  const [voiceLang, setVoiceLang] = useState<"fr" | "en">("fr");
  const [motion, setMotion] = useState(DEFAULT_MOTION);
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>("9:16");
  const [step, setStep] = useState<Step>("idle");
  const [shots, setShots] = useState<Shot[]>([]);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const assembling = useRef(false);

  // Latest form values, read when the clips finish (outside React's render).
  const latest = useRef({ name, hook, cta, aspectRatio, voice, voiceLang, participant });
  useEffect(() => {
    latest.current = { name, hook, cta, aspectRatio, voice, voiceLang, participant };
  }, [name, hook, cta, aspectRatio, voice, voiceLang, participant]);
  const shotsRef = useRef<Shot[]>([]);
  const settled = useRef(new Map<string, Video>());

  const fail = useCallback((message: string) => {
    setError(message);
    setStep("idle");
    toast.error(message);
  }, []);

  const assemble = useCallback(() => {
    const shots = shotsRef.current;
    if (!shots.length || assembling.current) return;
    const clips = shots.map((s) => settled.current.get(s.videoId));
    if (clips.some((c) => !c)) return; // still waiting on a clip
    assembling.current = true;

    const failed = clips.find((c) => c?.status === "failed");
    if (failed) return fail(failed.errorMessage ?? "A clip failed to generate. Nothing was assembled.");

    setStep("assembling");
    const { name, hook, cta, aspectRatio, voice, voiceLang, participant } = latest.current;
    fetch("/api/ads", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: name.trim(),
        hook: hook.trim(),
        cta: cta.trim(),
        aspectRatio,
        shots,
        ...(participant && { participant }),
        voiceover: voice.trim() ? { text: voice.trim(), language: voiceLang } : null,
      }),
    })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok) return fail(data.error ?? "Couldn't build the ads.");
        setResult(data as Result);
        setStep("done");
        toast.success(data.classic ? "Both ads are ready" : "Your ad is ready");
      })
      .catch(() => fail("Network error while building the ads."));
  }, [fail]);

  const onSettled = useCallback(
    (video: Video) => {
      settled.current.set(video.id, video);
      assemble();
    },
    [assemble],
  );

  const { videos, upsert } = useVideos([], { onSettled });
  const busy = step !== "idle" && step !== "done";

  const addFiles = (list: FileList | File[]) => {
    const next = [...photos];
    for (const file of Array.from(list)) {
      if (next.length >= MAX_PHOTOS) {
        toast.error(`Use up to ${MAX_PHOTOS} photos per ad.`);
        break;
      }
      if (!ACCEPTED_IMAGE_TYPES.includes(file.type)) {
        toast.error(`${file.name}: use a PNG, JPG or WebP image.`);
        continue;
      }
      if (file.size > MAX_IMAGE_BYTES) {
        toast.error(`${file.name} is over 10 MB.`);
        continue;
      }
      next.push({ file, previewUrl: URL.createObjectURL(file) });
    }
    setPhotos(next);
  };

  const removePhoto = (i: number) => {
    URL.revokeObjectURL(photos[i].previewUrl);
    setPhotos(photos.filter((_, j) => j !== i));
  };

  const start = async () => {
    if (busy) return;
    if (study && !participant) return fail("Choose your participant code.");
    if (!photos.length) return fail("Add at least one product photo.");
    if (!name.trim()) return fail("Give the product a name.");
    setError(null);
    setResult(null);
    assembling.current = false;
    settled.current.clear();
    shotsRef.current = [];

    const supabase = createClient();
    const started: Shot[] = [];
    try {
      setStep("uploading");
      for (const photo of photos) {
        const ext = photo.file.type.split("/")[1]?.replace("jpeg", "jpg") ?? "jpg";
        const imagePath = `${userId}/${crypto.randomUUID()}.${ext}`;
        const { error: upErr } = await supabase.storage
          .from("inputs")
          .upload(imagePath, photo.file, { contentType: photo.file.type });
        if (upErr) return fail(`Couldn't upload ${photo.file.name}: ${upErr.message}`);

        const res = await fetch("/api/videos", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ prompt: `${name.trim()}. ${motion.trim()}`, aspectRatio, imagePath, model, ...(study && { participant }) }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) return fail(data.error ?? "Couldn't start generation.");
        upsert(data.video);
        started.push({ videoId: data.video.id, imagePath });
      }
      shotsRef.current = started;
      setShots(started);
      setStep("generating");
      assemble(); // in case a clip settled while the others were starting
    } catch {
      fail("Network error. Check your connection and try again.");
    }
  };

  const done = shots.filter((s) => videos.find((v) => v.id === s.videoId)?.status === "completed").length;
  const label =
    step === "uploading"
      ? "Uploading photos…"
      : step === "generating"
        ? `Generating clips (${done}/${shots.length})…`
        : step === "assembling"
          ? study
            ? "Building your ad…"
            : "Building both ads…"
          : study
            ? "Make my ad"
            : "Make AI ad + classic ad";

  return (
    <div className="mx-auto grid w-full max-w-[1100px] flex-1 items-start gap-6 px-4 py-6 sm:px-6 lg:grid-cols-[440px_minmax(0,1fr)] lg:py-8">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          start();
        }}
        className="flex flex-col gap-5 rounded-2xl border border-line bg-surface p-5 shadow-[var(--shadow-pop)] sm:p-6"
      >
        <div>
          <h1 className="font-display text-[34px] leading-[1.05] tracking-tight">
            Photos in, <em className="text-gradient">{study ? "your ad" : "two ads"}</em> out.
          </h1>
          <p className="mt-2 text-sm text-fg-muted">
            {study
              ? "Upload up to 3 photos of your product, with no people in them. Fill in the text. You get a short video ad in a few minutes."
              : "Upload any product photos. You get a 6–7 s AI ad and a plain slideshow of the same photos with the same text, voice-over and music, side by side."}
          </p>
        </div>

        {study && (
          <div className="flex flex-col gap-1.5">
            <label htmlFor="participant" className="text-[13px] font-medium text-fg-muted">
              Your participant code
            </label>
            <select
              id="participant"
              value={participant}
              onChange={(e) => setParticipant(e.target.value)}
              disabled={busy}
              className="h-10 w-40 rounded-xl border border-line-strong bg-canvas/40 px-3 text-sm text-fg"
            >
              <option value="">Choose…</option>
              {CODES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
        )}

        <div>
          <div className="mb-2 flex items-baseline justify-between">
            <span className="text-[13px] font-medium text-fg-muted">Product photos</span>
            <span className="text-xs text-fg-subtle">
              {photos.length}/{MAX_PHOTOS} · PNG, JPG or WebP · up to 10 MB
            </span>
          </div>
          <input
            ref={inputRef}
            type="file"
            multiple
            accept={ACCEPTED_IMAGE_TYPES.join(",")}
            className="sr-only"
            tabIndex={-1}
            aria-hidden
            onChange={(e) => {
              if (e.target.files) addFiles(e.target.files);
              e.target.value = "";
            }}
          />
          <div className="grid grid-cols-3 gap-2">
            {photos.map((p, i) => (
              <div key={p.previewUrl} className="relative aspect-square overflow-hidden rounded-xl border border-line-strong">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={p.previewUrl} alt={`Product photo ${i + 1}`} className="size-full object-cover" />
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => removePhoto(i)}
                  aria-label={`Remove photo ${i + 1}`}
                  className="absolute right-1 top-1 grid size-6 place-items-center rounded-full bg-black/70 text-white hover:bg-danger disabled:opacity-50"
                >
                  <X className="size-3.5" />
                </button>
              </div>
            ))}
            {photos.length < MAX_PHOTOS && (
              <button
                type="button"
                disabled={busy}
                onClick={() => inputRef.current?.click()}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  addFiles(e.dataTransfer.files);
                }}
                className="grid aspect-square place-items-center rounded-xl border border-dashed border-line-strong bg-canvas/40 text-fg-muted transition hover:border-white/25 hover:bg-raised disabled:opacity-50"
              >
                <span className="flex flex-col items-center gap-1 text-xs">
                  <ImagePlus className="size-5" />
                  Add photo
                </span>
              </button>
            )}
          </div>
        </div>

        <Field label="Product name" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} placeholder="e.g. Shea butter curl cream" disabled={busy} />
        <Field label="Headline (first part of the ad)" value={hook} onChange={(e) => setHook(e.target.value)} maxLength={120} placeholder="e.g. Soft, defined curls all day" disabled={busy} />
        <Field label="Call to action (end of the ad)" value={cta} onChange={(e) => setCta(e.target.value)} maxLength={80} placeholder="e.g. Shop now" disabled={busy} />

        <div className="flex flex-col gap-1.5">
          <div className="flex items-baseline justify-between">
            <label htmlFor="voice" className="text-[13px] font-medium text-fg-muted">
              {study ? "Voice-over" : "Voice-over (both ads)"}
            </label>
            <span className="text-xs text-fg-subtle">Optional · about 15 words fit in 7 s</span>
          </div>
          <textarea
            id="voice"
            value={voice}
            onChange={(e) => setVoice(e.target.value)}
            disabled={busy}
            rows={2}
            maxLength={400}
            placeholder="e.g. Des boucles douces et définies, toute la journée."
            className="w-full rounded-xl border border-line-strong bg-canvas/40 p-3 text-sm text-fg"
          />
          <select
            aria-label="Voice-over language"
            value={voiceLang}
            onChange={(e) => setVoiceLang(e.target.value as "fr" | "en")}
            disabled={busy || !voice.trim()}
            className="h-9 w-40 rounded-lg border border-line-strong bg-canvas/40 px-2 text-sm text-fg disabled:opacity-50"
          >
            <option value="fr">French</option>
            <option value="en">English</option>
          </select>
        </div>

        {!study && (
          <div className="flex flex-col gap-1.5">
            <label htmlFor="model" className="text-[13px] font-medium text-fg-muted">
              Video model
            </label>
            <select
              id="model"
              value={model}
              onChange={(e) => setModel(e.target.value as VideoModel)}
              disabled={busy}
              className="h-10 rounded-xl border border-line-strong bg-canvas/40 px-3 text-sm text-fg"
            >
              <option value="hailuo">MiniMax Hailuo 02 (6 s clips, ignores format)</option>
              <option value="seedance">Seedance Lite (deprecated on fal, see note)</option>
              <option value="wan">Wan 2.2 (about 5 s)</option>
            </select>
          </div>
        )}

        <AspectPicker value={aspectRatio} onChange={setAspectRatio} disabled={busy} />

        {!study && (
          <details className="text-sm text-fg-muted">
            <summary className="cursor-pointer text-[13px] font-medium">Motion instructions</summary>
            <textarea
              value={motion}
              onChange={(e) => setMotion(e.target.value)}
              disabled={busy}
              rows={4}
              maxLength={600}
              className="mt-2 w-full rounded-xl border border-line-strong bg-canvas/40 p-3 text-sm text-fg"
            />
          </details>
        )}

        {error && (
          <p role="alert" className="text-[13px] text-danger">
            {error}
          </p>
        )}

        <Button type="submit" size="lg" disabled={busy} loading={busy}>
          {label}
        </Button>
      </form>

      <section aria-live="polite" className={study ? "grid max-w-sm gap-4" : "grid gap-4 sm:grid-cols-2"}>
        {result ? (
          <>
            <ResultCard title={study ? "Your ad" : "AI ad"} src={result.ai} aspectRatio={aspectRatio} file={`${adSlug(name)}-ai.mp4`} />
            {result.classic && <ResultCard title="Classic ad (slideshow)" src={result.classic} aspectRatio={aspectRatio} file={`${adSlug(name)}-classic.mp4`} />}
          </>
        ) : (
          <div className="grid min-h-64 place-items-center rounded-2xl border border-dashed border-line-strong p-8 text-center text-sm text-fg-muted sm:col-span-2">
            {busy ? (
              <span className="flex items-center gap-2">
                <Loader2 className="size-4 animate-spin" aria-hidden /> {label}
              </span>
            ) : (
              study ? "Your ad will appear here." : "Your two ads will appear here."
            )}
          </div>
        )}
      </section>
    </div>
  );
}

const adSlug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "ad";

function ResultCard({ title, src, aspectRatio, file }: { title: string; src: string; aspectRatio: AspectRatio; file: string }) {
  return (
    <div className="flex flex-col gap-2 rounded-2xl border border-line bg-surface p-3">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-medium">{title}</h2>
        <a href={src} download={file} className="inline-flex items-center gap-1.5 text-[13px] text-accent hover:underline">
          <Download className="size-4" aria-hidden /> Download
        </a>
      </div>
      <video
        src={src}
        controls
        playsInline
        loop
        className="w-full rounded-xl bg-black"
        style={{ aspectRatio: aspectRatio === "9:16" ? "9 / 16" : "16 / 9" }}
      />
    </div>
  );
}
