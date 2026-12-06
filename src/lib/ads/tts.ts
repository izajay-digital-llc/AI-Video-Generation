import "server-only";

export type VoiceLanguage = "fr" | "en";

export const TTS_MODELS = {
  elevenlabs: "fal-ai/elevenlabs/tts/turbo-v2.5",
  minimax: "fal-ai/minimax/speech-02-hd",
  gemini: "fal-ai/gemini-3.1-flash-tts",
} as const;
export type TtsService = keyof typeof TTS_MODELS;

const LANGUAGE_NAME: Record<VoiceLanguage, string> = { fr: "French", en: "English" };
/** Gemini names its languages with the country. */
const GEMINI_LANGUAGE: Record<VoiceLanguage, string> = { fr: "French (France)", en: "English (US)" };

/** Request bodies follow each model's schema on fal (checked against its API page). */
function body(service: TtsService, text: string, language: VoiceLanguage, speed?: number) {
  if (service === "elevenlabs") return { text, language_code: language };
  // No style prompt: the voice is the model's default, like the others (default voice "Kore").
  if (service === "gemini") return { prompt: text, language_code: GEMINI_LANGUAGE[language], output_format: "mp3" };
  // MiniMax: `speed` (default 1) is the only setting changed; the default voice stays.
  return {
    text,
    language_boost: LANGUAGE_NAME[language],
    output_format: "url",
    ...(speed && { voice_setting: { voice_id: "Wise_Woman", vol: 1, speed, pitch: 0 } }),
  };
}

export type Voiceover = { file: Buffer; model: string; seconds: number };

/**
 * Synthesises a voice-over with a speech model hosted on fal, using the same
 * key as the video models. Returns MP3 bytes. Cost is not returned by fal; it
 * is read from the fal billing page and added to the test log by hand.
 */
export async function synthesizeVoice(opts: {
  text: string;
  language: VoiceLanguage;
  service?: TtsService;
  /** Speaking speed, MiniMax only (1 = default). */
  speed?: number;
}): Promise<Voiceover> {
  const key = process.env.FAL_KEY;
  if (!key) throw new Error("FAL_KEY is not set, so no voice-over can be made.");
  const service = opts.service ?? ((process.env.FAL_TTS_SERVICE as TtsService) || "elevenlabs");
  const model = TTS_MODELS[service];
  if (!model) throw new Error(`Unknown text-to-speech service: ${service}`);

  const started = Date.now();
  const res = await fetch(`https://fal.run/${model}`, {
    method: "POST",
    headers: { Authorization: `Key ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify(body(service, opts.text, opts.language, opts.speed)),
    cache: "no-store",
  });
  if (!res.ok) {
    const detail = (await res.text().catch(() => "")).slice(0, 200);
    if (res.status === 401 || res.status === 403) throw new Error("The speech service rejected our API key or the account is out of credits.");
    throw new Error(`Voice-over failed (${res.status}): ${detail}`);
  }
  const json = (await res.json()) as { audio?: { url?: string } };
  const url = json.audio?.url;
  if (!url) throw new Error("The speech service returned no audio.");

  const audio = await fetch(url, { cache: "no-store" });
  if (!audio.ok) throw new Error(`Could not download the voice-over (${audio.status}).`);
  return {
    file: Buffer.from(await audio.arrayBuffer()),
    model,
    seconds: Math.round((Date.now() - started) / 100) / 10,
  };
}
