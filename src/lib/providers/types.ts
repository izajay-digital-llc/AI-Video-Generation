import type { AspectRatio, VideoModel } from "@/lib/types";

export type GenerationRequest = {
  prompt: string;
  aspectRatio: AspectRatio;
  /** Publicly fetchable (e.g. signed) URL of the optional starting frame. */
  imageUrl?: string;
  /** Which research model to use (fal only). Omit for the env-configured default. */
  model?: VideoModel;
  /** Extra request fields that replace the model's defaults (fal only). */
  overrides?: Record<string, unknown>;
};

export type GenerationState =
  | { status: "queued" | "processing" }
  | { status: "completed"; videoUrl: string }
  | { status: "failed"; error: string };

/**
 * Minimal contract every video model integration implements. Adding a new
 * provider (Runway, Kling, Veo, …) means adding one file that satisfies this.
 */
export interface VideoProvider {
  readonly name: string;
  createGeneration(req: GenerationRequest): Promise<{ jobId: string }>;
  getGeneration(jobId: string): Promise<GenerationState>;
}

export class ProviderError extends Error {
  constructor(
    message: string,
    readonly status = 502,
  ) {
    super(message);
    this.name = "ProviderError";
  }
}
