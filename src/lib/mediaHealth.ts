import type { StoryboardPanel } from "../types/studio";

export interface MediaHealthBatchResult {
  ok: boolean;
  healthy: Record<string, boolean>;
  missing: string[];
  totalChecked: number;
}

/**
 * Checks which /api/media/* URLs actually exist with non-zero bytes on disk.
 * Falls back gracefully (empty missing list) if the endpoint is unreachable.
 */
export async function verifyMediaUrlsOnServer(
  urls: string[],
  signal?: AbortSignal,
): Promise<MediaHealthBatchResult> {
  const unique = Array.from(
    new Set(
      urls
        .map((u) => (typeof u === "string" ? u.trim() : ""))
        .filter((u) => u.startsWith("/api/media/")),
    ),
  );
  if (unique.length === 0) {
    return { ok: true, healthy: {}, missing: [], totalChecked: 0 };
  }
  try {
    const res = await fetch("/api/media/verify-batch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal,
      body: JSON.stringify({ urls: unique }),
    });
    if (!res.ok) {
      return { ok: false, healthy: {}, missing: [], totalChecked: unique.length };
    }
    const data = (await res.json()) as Partial<MediaHealthBatchResult>;
    return {
      ok: Boolean(data.ok),
      healthy: data.healthy || {},
      missing: Array.isArray(data.missing) ? data.missing : [],
      totalChecked: Number(data.totalChecked || unique.length),
    };
  } catch {
    return { ok: false, healthy: {}, missing: [], totalChecked: unique.length };
  }
}

export function isPanelMediaMissingOrBroken(
  panel: Pick<StoryboardPanel, "imageUrl">,
  missingSet?: Set<string>,
): boolean {
  const url = (panel.imageUrl || "").trim();
  if (!url) return true;
  if (missingSet && missingSet.has(url)) return true;
  return false;
}

export async function collectMissingMediaSetForPanels(
  panels: Array<Pick<StoryboardPanel, "imageUrl">>,
  signal?: AbortSignal,
): Promise<Set<string>> {
  const urls = panels
    .map((p) => (p.imageUrl || "").trim())
    .filter((u) => u.startsWith("/api/media/"));
  if (urls.length === 0) return new Set();
  const res = await verifyMediaUrlsOnServer(urls, signal);
  return new Set(res.missing);
}
