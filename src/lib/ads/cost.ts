import "server-only";

export type FalUsage = { cost: number; quantity: number; unit: string };

/**
 * What fal billed on one endpoint over a time window, read from its usage API
 * (the same figures as the billing page): the cost, the billed quantity and its
 * unit (seconds, characters...). Returns null when it can't be read (no key, key
 * without usage access, rate limit, or fal hasn't posted the charge yet).
 *
 * The usage API sums per endpoint and time, not per request, so the figure
 * covers everything run on that endpoint in the window. Callers that share it out
 * across several outputs should compare `quantity` with what they expect first.
 */
export async function falUsage(endpointId: string, from: Date, to: Date): Promise<FalUsage | null> {
  const key = process.env.FAL_KEY;
  if (!key) return null;
  const qs = new URLSearchParams({
    endpoint_id: endpointId,
    start: from.toISOString(),
    end: to.toISOString(),
    expand: "summary",
  });
  try {
    const res = await fetch(`https://api.fal.ai/v1/models/usage?${qs}`, {
      headers: { Authorization: `Key ${key}` },
      cache: "no-store",
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { summary?: { endpoint_id: string; cost?: number; quantity?: number; unit?: string }[] };
    const rows = (json.summary ?? []).filter((r) => r.endpoint_id === endpointId);
    if (rows.length === 0) return null;
    return {
      cost: Math.round(rows.reduce((sum, r) => sum + (r.cost ?? 0), 0) * 10000) / 10000,
      quantity: rows.reduce((sum, r) => sum + (r.quantity ?? 0), 0),
      unit: rows[0].unit ?? "",
    };
  } catch {
    return null;
  }
}

/** Just the cost of `falUsage`, or null. */
export async function falCost(endpointId: string, from: Date, to: Date): Promise<number | null> {
  return (await falUsage(endpointId, from, to))?.cost ?? null;
}
