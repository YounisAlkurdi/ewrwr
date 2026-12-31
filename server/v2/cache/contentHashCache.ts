import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { assertNonEmptyString, assertSafeMediaUrl, normalizeEntityKey, nowIso, parseJsonObject } from "../domain/entities";

export interface CacheEntry {
  cacheKey: string;
  kind: string;
  payload: Record<string, unknown>;
  mediaUrl: string | null;
  createdAt: string;
}

export interface CacheKeyInput {
  kind: string;
  model?: string;
  version?: string | number;
  prompt?: string;
  refs?: string[];
  params?: Record<string, unknown>;
}

export interface CacheStats {
  totalEntries: number;
  hits: number;
  misses: number;
  coalesced: number;
  savedCalls: number;
}

interface CacheRow {
  cache_key: string;
  kind: string;
  payload_json: string;
  media_url: string | null;
  created_at: string;
}

/**
 * Recursively sorts object keys so semantically identical inputs produce
 * the exact same SHA-256 hash regardless of property insertion order.
 */
function canonicalizeValue(value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") {
    return value.normalize("NFKC").replace(/\s+/g, " ").trim();
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeValue(item));
  }
  if (typeof value === "object") {
    const obj = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(obj).sort()) {
      if (obj[key] !== undefined) {
        sorted[key] = canonicalizeValue(obj[key]);
      }
    }
    return sorted;
  }
  return String(value);
}

/**
 * Produces a deterministic cache key immune to key ordering, whitespace jitter,
 * and Arabic diacritic/zero-width noise inside prompts.
 */
export function buildCacheKey(input: CacheKeyInput): string {
  const kind = assertNonEmptyString(input.kind, "kind", 80).toLowerCase();
  const normalizedPrompt = input.prompt ? normalizeEntityKey(input.prompt) : "";
  const sortedRefs = Array.isArray(input.refs)
    ? Array.from(new Set(input.refs.map((r) => String(r).trim()).filter(Boolean))).sort()
    : [];
  const canonicalPayload = canonicalizeValue({
    kind,
    model: input.model ? String(input.model).trim().toLowerCase() : "",
    version: input.version ?? 1,
    prompt: normalizedPrompt,
    refs: sortedRefs,
    params: input.params ?? {},
  });
  const digest = crypto
    .createHash("sha256")
    .update(JSON.stringify(canonicalPayload), "utf8")
    .digest("hex")
    .slice(0, 32);
  return `${kind}:v${input.version ?? 1}:${digest}`;
}

/**
 * Persistent SQLite content-hash cache with in-flight single-flight coalescing.
 * - Prevents paying twice for identical prompts/images across runs and server restarts.
 * - Coalesces simultaneous identical requests so compute runs exactly once.
 * - Never caches rejected/failed computations.
 */
export class ContentHashCache {
  private readonly db: DatabaseSync;
  private readonly inFlight = new Map<string, Promise<CacheEntry>>();
  private hits = 0;
  private misses = 0;
  private coalesced = 0;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  get(cacheKey: string): CacheEntry | null {
    const key = assertNonEmptyString(cacheKey, "cacheKey", 200);
    const row = this.db
      .prepare(`SELECT cache_key, kind, payload_json, media_url, created_at FROM asset_cache WHERE cache_key = ?`)
      .get(key) as CacheRow | undefined;
    if (!row) return null;
    return {
      cacheKey: row.cache_key,
      kind: row.kind,
      payload: parseJsonObject(row.payload_json),
      mediaUrl: row.media_url,
      createdAt: row.created_at,
    };
  }

  set(entry: {
    cacheKey: string;
    kind: string;
    payload: Record<string, unknown>;
    mediaUrl?: string | null;
  }): CacheEntry {
    const cacheKey = assertNonEmptyString(entry.cacheKey, "cacheKey", 200);
    const kind = assertNonEmptyString(entry.kind, "kind", 80).toLowerCase();
    const mediaUrl = assertSafeMediaUrl(entry.mediaUrl ?? null, "mediaUrl");
    const createdAt = nowIso();
    const payloadJson = JSON.stringify(entry.payload ?? {});

    this.db
      .prepare(
        `INSERT INTO asset_cache (cache_key, kind, payload_json, media_url, created_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(cache_key) DO UPDATE SET
           kind = excluded.kind,
           payload_json = excluded.payload_json,
           media_url = excluded.media_url,
           created_at = excluded.created_at`,
      )
      .run(cacheKey, kind, payloadJson, mediaUrl, createdAt);

    return {
      cacheKey,
      kind,
      payload: entry.payload ?? {},
      mediaUrl,
      createdAt,
    };
  }

  invalidate(cacheKey: string): boolean {
    const key = assertNonEmptyString(cacheKey, "cacheKey", 200);
    const res = this.db.prepare(`DELETE FROM asset_cache WHERE cache_key = ?`).run(key);
    return Number(res.changes ?? 0) > 0;
  }

  invalidateByKind(kind: string): number {
    const k = assertNonEmptyString(kind, "kind", 80).toLowerCase();
    const res = this.db.prepare(`DELETE FROM asset_cache WHERE kind = ?`).run(k);
    return Number(res.changes ?? 0);
  }

  /**
   * Returns cached entry if present, joins existing in-flight computation if concurrent,
   * or executes `computeFn` once and persists the result atomically.
   * Rejections are never cached and always clear the in-flight slot.
   */
  async getOrCompute(
    cacheKey: string,
    kind: string,
    computeFn: () => Promise<{ payload: Record<string, unknown>; mediaUrl?: string | null }>,
  ): Promise<{ entry: CacheEntry; source: "cache" | "coalesced" | "computed" }> {
    const key = assertNonEmptyString(cacheKey, "cacheKey", 200);
    const existing = this.get(key);
    if (existing) {
      this.hits += 1;
      return { entry: existing, source: "cache" };
    }

    const pending = this.inFlight.get(key);
    if (pending) {
      this.coalesced += 1;
      const entry = await pending;
      return { entry, source: "coalesced" };
    }

    this.misses += 1;
    const promise = (async () => {
      const result = await computeFn();
      return this.set({
        cacheKey: key,
        kind,
        payload: result.payload,
        mediaUrl: result.mediaUrl ?? null,
      });
    })();

    this.inFlight.set(key, promise);
    try {
      const entry = await promise;
      return { entry, source: "computed" };
    } finally {
      this.inFlight.delete(key);
    }
  }

  stats(): CacheStats {
    const row = this.db.prepare(`SELECT COUNT(*) AS cnt FROM asset_cache`).get() as
      | { cnt?: number }
      | undefined;
    return {
      totalEntries: typeof row?.cnt === "number" ? row.cnt : 0,
      hits: this.hits,
      misses: this.misses,
      coalesced: this.coalesced,
      savedCalls: this.hits + this.coalesced,
    };
  }
}
