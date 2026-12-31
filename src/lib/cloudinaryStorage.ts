import crypto from "crypto";

export interface CloudinaryConfig {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
  folder: string;
}

export interface CloudinaryUploadResult {
  url: string;
  publicId: string;
  bytes: number;
  width?: number;
  height?: number;
  format?: string;
}

const DEFAULT_CLOUDINARY_FOLDER = "sifr-studio";

export function parseCloudinaryConfig(
  env: Record<string, string | undefined> = typeof process !== "undefined" ? process.env : {},
): CloudinaryConfig | null {
  const cloudName = String(env.CLOUDINARY_CLOUD_NAME || "").trim();
  const apiKey = String(env.CLOUDINARY_API_KEY || "").trim();
  const apiSecret = String(env.CLOUDINARY_API_SECRET || "").trim();
  if (!cloudName || !apiKey || !apiSecret) return null;
  if (!/^[a-zA-Z0-9_-]{2,80}$/.test(cloudName)) return null;
  const rawFolder = String(env.CLOUDINARY_FOLDER || DEFAULT_CLOUDINARY_FOLDER).trim();
  const folder =
    rawFolder
      .replace(/[^a-zA-Z0-9/_-]+/g, "-")
      .replace(/^\/+|\/+$/g, "")
      .slice(0, 80) || DEFAULT_CLOUDINARY_FOLDER;
  return { cloudName, apiKey, apiSecret, folder };
}

export function isCloudinaryConfigured(
  env: Record<string, string | undefined> = typeof process !== "undefined" ? process.env : {},
): boolean {
  return parseCloudinaryConfig(env) !== null;
}

export function isAllowedCloudinaryUrl(rawUrl: unknown, expectedCloudName?: string): boolean {
  if (typeof rawUrl !== "string") return false;
  const trimmed = rawUrl.trim();
  if (!trimmed.startsWith("https://")) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") return false;
    if (parsed.hostname.toLowerCase() !== "res.cloudinary.com") return false;
    if (expectedCloudName) {
      const segs = parsed.pathname.split("/").filter(Boolean);
      if (segs[0] !== expectedCloudName) return false;
    }
    return parsed.pathname.length > 4;
  } catch {
    return false;
  }
}

export function buildCloudinaryUploadSignature(
  params: Record<string, string | number>,
  apiSecret: string,
): string {
  const toSign = Object.keys(params)
    .filter((k) => params[k] !== undefined && params[k] !== null && String(params[k]) !== "")
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join("&");
  return crypto.createHash("sha1").update(`${toSign}${apiSecret}`).digest("hex");
}

function extFromMimeSafe(mimeType: string): string {
  const m = (mimeType || "").toLowerCase();
  if (m.includes("png")) return "png";
  if (m.includes("webp")) return "webp";
  if (m.includes("gif")) return "gif";
  return "jpg";
}

export async function uploadBufferToCloudinary(args: {
  buffer: Buffer;
  mimeType: string;
  publicId?: string;
  config: CloudinaryConfig;
  timestampSec?: number;
  fetchImpl?: typeof fetch;
}): Promise<CloudinaryUploadResult> {
  const { buffer, mimeType, config } = args;
  if (!buffer || buffer.byteLength === 0) {
    throw new Error("EMPTY_IMAGE_BUFFER");
  }
  const timestamp = Math.floor(args.timestampSec ?? Date.now() / 1000);
  const hash = crypto.createHash("sha256").update(buffer).digest("hex").slice(0, 24);
  const safePublicId =
    String(args.publicId || hash)
      .replace(/[^a-zA-Z0-9_-]+/g, "-")
      .slice(0, 80) || hash;

  const signParams: Record<string, string | number> = {
    folder: config.folder,
    overwrite: "true",
    public_id: safePublicId,
    timestamp,
  };
  const signature = buildCloudinaryUploadSignature(signParams, config.apiSecret);

  const form = new FormData();
  const ext = extFromMimeSafe(mimeType);
  const blob = new Blob([new Uint8Array(buffer)], { type: mimeType || "image/webp" });
  form.append("file", blob, `${safePublicId}.${ext}`);
  form.append("api_key", config.apiKey);
  form.append("timestamp", String(timestamp));
  form.append("folder", config.folder);
  form.append("public_id", safePublicId);
  form.append("overwrite", "true");
  form.append("signature", signature);

  const doFetch = args.fetchImpl || fetch;
  const endpoint = `https://api.cloudinary.com/v1_1/${encodeURIComponent(config.cloudName)}/image/upload`;
  const resp = await doFetch(endpoint, {
    method: "POST",
    body: form,
  });
  const body = (await resp.json().catch(() => ({}))) as {
    secure_url?: string;
    public_id?: string;
    bytes?: number;
    width?: number;
    height?: number;
    format?: string;
    error?: { message?: string };
  };
  if (!resp.ok || !body.secure_url) {
    throw new Error(body?.error?.message || `CLOUDINARY_UPLOAD_HTTP_${resp.status}`);
  }
  return {
    url: body.secure_url,
    publicId: body.public_id || `${config.folder}/${safePublicId}`,
    bytes: Number(body.bytes || buffer.byteLength),
    width: typeof body.width === "number" ? body.width : undefined,
    height: typeof body.height === "number" ? body.height : undefined,
    format: body.format,
  };
}

const LOCAL_MEDIA_URL_RE = /^\/api\/media\/([a-f0-9]{16,64}\.(?:png|jpg|jpeg|webp|gif))$/i;
const HASHED_BASENAME_RE = /^([a-f0-9]{16,64})\.(png|jpg|jpeg|webp|gif)$/i;

/**
 * Verifies a saved media reference whether stored locally under `/api/media/<hash>.<ext>`
 * or uploaded directly to Cloudinary (`https://res.cloudinary.com/...`).
 * When Cloudinary is active, checks the local disk cache copy (`<hash>.<ext>` or URL hash)
 * first so exact byte size is reported whenever cached.
 */
export function verifySavedMediaReference(
  url: unknown,
  getDiskBytes: (filename: string) => number,
  expectedCloudName?: string,
): { ok: boolean; bytes: number; source: "disk" | "cloudinary" | "none" } {
  if (typeof url !== "string") return { ok: false, bytes: 0, source: "none" };
  const trimmed = url.trim();
  if (!trimmed) return { ok: false, bytes: 0, source: "none" };

  const localMatch = trimmed.match(LOCAL_MEDIA_URL_RE);
  if (localMatch) {
    const bytes = getDiskBytes(localMatch[1]);
    return bytes > 0 ? { ok: true, bytes, source: "disk" } : { ok: false, bytes: 0, source: "none" };
  }

  if (isAllowedCloudinaryUrl(trimmed, expectedCloudName)) {
    try {
      const pathname = new URL(trimmed).pathname;
      const lastSeg = pathname.split("/").filter(Boolean).pop() || "";
      const hashMatch = lastSeg.match(HASHED_BASENAME_RE);
      if (hashMatch) {
        const cachedBytes = getDiskBytes(`${hashMatch[1]}.${hashMatch[2].toLowerCase()}`);
        if (cachedBytes > 0) {
          return { ok: true, bytes: cachedBytes, source: "cloudinary" };
        }
      }
      const urlHash = crypto.createHash("sha256").update(trimmed).digest("hex").slice(0, 24);
      for (const ext of ["webp", "png", "jpg", "jpeg", "gif"]) {
        const urlCachedBytes = getDiskBytes(`${urlHash}.${ext}`);
        if (urlCachedBytes > 0) {
          return { ok: true, bytes: urlCachedBytes, source: "cloudinary" };
        }
      }
    } catch {
      // Fall back to confirmed valid Cloudinary URL below.
    }
    return { ok: true, bytes: 1, source: "cloudinary" };
  }

  return { ok: false, bytes: 0, source: "none" };
}

