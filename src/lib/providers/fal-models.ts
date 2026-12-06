import type { AspectRatio } from "@/lib/types";

/**
 * The three video models the research compares, all run through the Client's
 * fal.ai key. Endpoint ids and input fields come from each model's API page on
 * fal (read 1 Dec 2026). Every optional "helper" is switched OFF on purpose
 * (prompt rewriting/expansion), so the baseline is the model on its own and
 * Axis 3 (prompt assistant) is not confounded by a hidden one.
 */
export type FalVideoSpec = {
  label: string;
  /** Endpoint ids. */
  text: string;
  image: string;
  /** Request body. `imageUrl` is set for image-to-video. */
  payload: (req: { prompt: string; aspectRatio: AspectRatio; imageUrl?: string }) => Record<string, unknown>;
  /** Shown in the logs and the report. */
  note: string;
};

export const FAL_VIDEO_MODELS = {
  hailuo: {
    label: "MiniMax Hailuo 02 Standard",
    text: "fal-ai/minimax/hailuo-02/standard/text-to-video",
    image: "fal-ai/minimax/hailuo-02/standard/image-to-video",
    // Shortest allowed clip is 6 s (6 or 10). No aspect_ratio field: the output
    // follows the input image (image-to-video) or the model default (text).
    payload: ({ prompt, imageUrl }) => ({
      prompt,
      duration: "6",
      prompt_optimizer: false,
      ...(imageUrl && { image_url: imageUrl, resolution: "768P" }),
    }),
    note: "6 s minimum, 768p, no aspect-ratio control",
  },
  seedance: {
    label: "ByteDance Seedance 1.0 Lite",
    text: "fal-ai/bytedance/seedance/v1/lite/text-to-video",
    image: "fal-ai/bytedance/seedance/v1/lite/image-to-video",
    payload: ({ prompt, aspectRatio, imageUrl }) => ({
      prompt,
      aspect_ratio: aspectRatio,
      resolution: "720p",
      duration: "5",
      ...(imageUrl && { image_url: imageUrl }),
    }),
    // fal marks these Lite endpoints deprecated and redirects them to
    // Seedance 1.0 Pro Fast. Record which model actually answered.
    note: "DEPRECATED on fal: redirected to Seedance 1.0 Pro Fast, price changes accordingly",
  },
  wan: {
    label: "Alibaba Wan 2.2 A14B",
    text: "fal-ai/wan/v2.2-a14b/text-to-video",
    image: "fal-ai/wan/v2.2-a14b/image-to-video",
    // No duration in seconds: 81 frames at 16 fps is about 5 s.
    payload: ({ prompt, aspectRatio, imageUrl }) => ({
      prompt,
      aspect_ratio: aspectRatio,
      resolution: "720p",
      num_frames: 81,
      frames_per_second: 16,
      enable_prompt_expansion: false,
      ...(imageUrl && { image_url: imageUrl }),
    }),
    note: "Scheduled for removal from fal on 4 Jan 2027",
  },
} satisfies Record<string, FalVideoSpec>;
