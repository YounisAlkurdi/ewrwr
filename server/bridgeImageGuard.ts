import crypto from "node:crypto";
import sharp from "sharp";

export type BridgeImageRejectCode =
  | "INVALID_IMAGE_BUFFER"
  | "IMAGE_TOO_SMALL"
  | "BAD_ASPECT_RATIO"
  | "DUPLICATE_IMAGE_HASH";

export interface BridgeImageValidationResult {
  ok: boolean;
  code?: BridgeImageRejectCode;
  message?: string;
  width?: number;
  height?: number;
  sha256?: string;
  format?: string;
}

export interface BridgeImageValidationOptions {
  buffer: Buffer;
  expectedAspectRatio?: string;
  isStripJob?: boolean;
  skipDuplicateCheck?: boolean;
  duplicateMatchPanelOrder?: number | null;
  minWidth?: number;
  minHeight?: number;
  /** Maximum allowed relative deviation from expected aspect ratio (default generous 0.45). */
  maxRatioDeviation?: number;
}

export function computeImageSha256(buffer: Buffer): string {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

function parseAspectRatioValue(raw?: string): number | null {
  if (!raw || typeof raw !== "string") return null;
  const cleaned = raw.trim();
  const match = cleaned.match(/^(\d+(?:\.\d+)?)\s*[:/x]\s*(\d+(?:\.\d+)?)$/i);
  if (!match) return null;
  const w = Number(match[1]);
  const h = Number(match[2]);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return null;
  return w / h;
}

/**
 * Deterministic pre-persist validation gate for images arriving from the Chrome Bridge.
 * Blocks corrupt buffers, tiny DOM icons/thumbnails, wildly mismatched aspect ratios,
 * and exact SHA-256 duplicates already assigned to another panel.
 */
export async function validateBridgeImage(
  options: BridgeImageValidationOptions,
): Promise<BridgeImageValidationResult> {
  const { buffer } = options;
  if (!Buffer.isBuffer(buffer) || buffer.byteLength < 128) {
    return {
      ok: false,
      code: "INVALID_IMAGE_BUFFER",
      message: "الصورة المستلمة فارغة أو تالفة.",
    };
  }

  const sha256 = computeImageSha256(buffer);

  let width = 0;
  let height = 0;
  let format = "";
  try {
    const meta = await sharp(buffer).metadata();
    width = Number(meta.width || 0);
    height = Number(meta.height || 0);
    format = String(meta.format || "").toLowerCase();
  } catch {
    return {
      ok: false,
      code: "INVALID_IMAGE_BUFFER",
      message: "تعذّر قراءة بيانات الصورة المستلمة (صيغة تالفة أو غير مدعومة).",
      sha256,
    };
  }

  const allowedFormats = new Set(["png", "jpeg", "jpg", "webp"]);
  if (!allowedFormats.has(format) || width <= 0 || height <= 0) {
    return {
      ok: false,
      code: "INVALID_IMAGE_BUFFER",
      message: "صيغة أو أبعاد الصورة غير مدعومة.",
      width,
      height,
      sha256,
      format,
    };
  }

  const minWidth = options.minWidth ?? 256;
  const minHeight = options.minHeight ?? (options.isStripJob ? 360 : 256);
  if (width < minWidth || height < minHeight) {
    return {
      ok: false,
      code: "IMAGE_TOO_SMALL",
      message: `تم رفض صورة مصغّرة أو أيقونة (${width}×${height}). المطلوب على الأقل ${minWidth}×${minHeight}.`,
      width,
      height,
      sha256,
      format,
    };
  }

  // Reject exact stale/duplicate DOM captures already attached to another panel
  if (!options.skipDuplicateCheck && options.duplicateMatchPanelOrder) {
    return {
      ok: false,
      code: "DUPLICATE_IMAGE_HASH",
      message: `تم رفض الصورة لأنها مطابقة تماماً (SHA-256) للصورة المحفوظة في اللوحة #${options.duplicateMatchPanelOrder}.`,
      width,
      height,
      sha256,
      format,
    };
  }

  // Validate orientation / aspect ratio tolerance so landscape images can't poison vertical strips (and vice versa)
  const expectedRatio = parseAspectRatioValue(options.expectedAspectRatio);
  if (expectedRatio) {
    const actualRatio = width / height;
    const isExpectedPortrait = expectedRatio < 0.85;
    const isExpectedLandscape = expectedRatio > 1.25;
    const isActualPortrait = actualRatio < 0.85;
    const isActualLandscape = actualRatio > 1.25;

    // Hard orientation conflict (e.g. 16:9 image for a 2:3 / 9:16 portrait or vertical strip)
    if (
      (options.isStripJob && actualRatio > 1.05) ||
      (isExpectedPortrait && isActualLandscape) ||
      (isExpectedLandscape && isActualPortrait)
    ) {
      return {
        ok: false,
        code: "BAD_ASPECT_RATIO",
        message: `أبعاد الصورة المستلمة (${width}×${height}) تتعارض مع الاتجاه المطلوب (${options.expectedAspectRatio}).`,
        width,
        height,
        sha256,
        format,
      };
    }

    const maxDev = options.maxRatioDeviation ?? 0.55;
    const relDev = Math.abs(actualRatio - expectedRatio) / expectedRatio;
    if (relDev > maxDev) {
      return {
        ok: false,
        code: "BAD_ASPECT_RATIO",
        message: `نسبة أبعاد الصورة (${width}×${height}) بعيدة جداً عن المطلوب (${options.expectedAspectRatio}).`,
        width,
        height,
        sha256,
        format,
      };
    }
  }

  return {
    ok: true,
    width,
    height,
    sha256,
    format,
  };
}
