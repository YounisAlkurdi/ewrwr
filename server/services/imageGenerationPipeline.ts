import type { GoogleGenAI } from "@google/genai";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import sharp from "sharp";
import { isAllowedCloudinaryUrl } from "../../src/lib/cloudinaryStorage";
import { resolveEnvironmentAngleForPanel } from "../../src/lib/chapterAutoBinder";
import {
  allocateReferenceSlots,
  compileProviderPrompt,
  compileRegionalBreakPrompt,
  resolveProviderCapabilities,
  shouldDropStandingBodyRef,
  type UnifiedRefDescriptor,
} from "../../src/lib/providerCapabilities";
import {
  buildFailoverQueue,
  buildIdentityLockSummary,
  isImageRefCapableAdapter,
  isQuotaOrRateLimitError,
  isReferenceVisualMode,
  type QuotaLedgerState,
} from "../../src/lib/quotaFailover";
import type { DirectImageResult } from "../automationService";
import { splitEnvironmentMultiAngleSheet } from "../envAngleSplitter";

export interface MinimalJsonResponder {
  status(code: number): MinimalJsonResponder;
  json(payload: unknown): unknown;
}

export interface ServerPersistTarget {
  projectId: string;
  kind:
    | "character-portrait"
    | "character-expressions"
    | "environment-ref"
    | "sub-landmark-ref"
    | "prop-hero"
    | "chapter-cover"
    | "panel-image"
    | "series-cover";
  entityId: string;
  chapterId?: string;
  subLandmarkId?: string;
  subLandmarkMeta?: {
    name?: string;
    descriptionAr?: string;
    englishDesc?: string;
    isDetailRef?: boolean;
  };
  preserveApproved?: boolean;
  sheetLayout?: "turnaround-4" | "turnaround-3-expr" | "expressions-sheet" | "portrait";
}

export interface RefImageInput {
  id?: string;
  name?: string;
  url?: string;
  approved?: boolean;
  sheetLayout?: "turnaround-4" | "turnaround-3-expr" | "expressions-sheet" | "portrait";
  entityType?: "human" | "dragon" | "creature" | "spirit";
  sheetMode?: "single-establishing" | "multi-angle-sheet";
  angleKey?: "establishing" | "reverse" | "depth";
  alreadySingleAngle?: boolean;
  screenSide?: "left" | "center" | "right";
}

export interface LoadedRefImage {
  name: string;
  kind: "character" | "environment" | "style" | "pose";
  buffer: Buffer;
  mimeType: string;
  filename: string;
  entityType?: "human" | "dragon" | "creature" | "spirit";
  viewLabel?: string;
  screenSide?: "left" | "center" | "right";
}

export interface ImagePipelineDeps {
  rootDir: string;
  mediaDir: string;
  ensureDataDir: () => void;
  getAiClient: () => GoogleGenAI;
  validateHttpBaseUrl: (rawUrl: string) => string;
  buildServerImageGuardrailsSuffix: (raw: unknown) => { pos: string; neg: string };
  parsePersistTarget: (raw: unknown) => ServerPersistTarget | null;
  persistImageTargetToStore: (
    target: ServerPersistTarget,
    imageUrl: string,
    modelUsed?: string,
    dimensions?: { width: number; height: number },
  ) => { persisted: boolean; revision?: number; updatedAt?: string };
  saveCompressedMediaBuffer: (buffer: Buffer, mimeType: string) => Promise<string>;
  verifySavedMediaUrl: (url: string) => { ok: boolean; bytes: number };
  loadQuotaLedger: () => QuotaLedgerState;
  getConfiguredProviderMap: () => Record<string, boolean>;
  parseRetryAfterMs: (headers: Headers, defaultMs?: number) => number;
  captureLiveRateLimitHeaders: (providerId: string, headers: Headers) => void;
  recordProviderSuccess: (providerId: string, model?: string) => void;
  recordProviderFailure: (
    providerId: string,
    errorMsg: string,
    markFailoverOut?: boolean,
    retryAfterMs?: number,
  ) => void;
  recordFailoverEvent: (params: {
    kind: "text" | "image";
    fromProvider: string;
    toProvider: string;
    reason: string;
    identityLockKept: boolean;
    identitySummary: string;
  }) => void;
  sendProviderError: (res: MinimalJsonResponder, err: unknown) => unknown;
}

export function stripDiffusionTextTriggers(raw: string): string {
  if (!raw) return "";
  return raw
    .replace(
      /\b(?:no|zero|without)\s+(?:any\s+)?(?:text|speech\s+bubbles?|dialogue\s*(?:boxes?|overlays?|bubbles?)?|captions?|letters?|watermarks?|signatures?|panel\s+(?:borders?|frames?)|white\s+borders?|hangul|arabic|english|korean|chinese|japanese)\b/gi,
      "",
    )
    .replace(/\b(?:hangul|chinese|cjk|arabic)\b/gi, "")
    .replace(/\b(?:speech\s*bubbles?|dialogue\s*(?:boxes?|overlays?|bubbles?)|lettering|captions?|watermarks?|panel\s+(?:borders?|frames?))\b/gi, "")
    .replace(/\s{2,}/g, " ")
    .replace(/([,.])\s*[,.]+/g, "$1")
    .trim();
}

export async function cropCharacterTurnaroundToSingleView(
  refImg: LoadedRefImage,
  sheetLayout?: string,
  cameraAngle?: string,
  shotType?: string,
  entityType?: "human" | "dragon" | "creature" | "spirit",
): Promise<LoadedRefImage> {
  if (refImg.kind !== "character") return refImg;
  const resolvedEntityType = entityType || refImg.entityType || "human";
  const isNonHuman = resolvedEntityType !== "human";
  const framingNorm = `${shotType || ""} ${cameraAngle || ""}`.toLowerCase();
  const isBack = /خلف|ظهر|من الخلف|\bback\b|\brear\b|from behind|over[-_\s]?the[-_\s]?shoulder|فوق الكتف/.test(framingNorm);
  const isSide = /جانب|بروفايل|\bside\b|\bprofile\b/.test(framingNorm);
  const isThreeQuarter = /3\/4|3-4|three[-_\s]?quarter|ثلاثة أرباع|مائل|dutch|tilt|dynamic|action|انقضاض|low[-_\s]?angle|منخفض/.test(framingNorm);

  const viewLabel = isBack
    ? "REAR BACK VIEW"
    : isSide
      ? "SIDE PROFILE VIEW"
      : isThreeQuarter
        ? "THREE-QUARTER (3/4) VIEW"
        : "FRONT VIEW";

  if (sheetLayout === "portrait") {
    return { ...refImg, entityType: resolvedEntityType, viewLabel: "SINGLE PORTRAIT VIEW" };
  }
  if (sheetLayout === "expressions-sheet") {
    return { ...refImg, entityType: resolvedEntityType, viewLabel: "6-EXPRESSION FACIAL SHEET" };
  }

  try {
    const meta = await sharp(refImg.buffer).metadata();
    const w = meta.width || 0;
    const h = meta.height || 0;
    if (!w || !h) return { ...refImg, entityType: resolvedEntityType, viewLabel };

    const isWideSheet =
      w / h >= 1.25 || sheetLayout === "turnaround-4" || sheetLayout === "turnaround-3-expr";
    if (!isWideSheet || w / h < 1.25) {
      return { ...refImg, entityType: resolvedEntityType, viewLabel };
    }

    const isCloseUp =
      !isNonHuman &&
      !/medium[-_\s]?close|mcu|متوسطة قريبة/.test(framingNorm) &&
      /extreme[-_\s]?close|ecu|close[-_\s]?up|\bcu\b|قريبة|headshot|eye|face/.test(framingNorm);
    const isMedium =
      !isNonHuman &&
      !isCloseUp &&
      !/\bwide\b|\bfull\b|واسعة|كاملة/.test(framingNorm) &&
      /medium|ms|mcu|متوسطة|over[-_\s]?(?:the[-_\s]?)?shoulder|ots|فوق الكتف/.test(framingNorm);

    let cropLeft = 0;
    let cropWidth = Math.floor(w * 0.25);
    let cropTop = 0;
    let cropHeight = h;

    let smartSegmented = false;
    try {
      const probeW = Math.min(360, w);
      const probeH = Math.max(80, Math.round((h / w) * probeW));
      const { data: px, info } = await sharp(refImg.buffer)
        .resize(probeW, probeH, { fit: "fill" })
        .removeAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      const ch = info.channels;
      const colInk = new Array<number>(probeW).fill(0);
      for (let x = 0; x < probeW; x++) {
        let nonWhite = 0;
        for (let y = 0; y < probeH; y++) {
          const idx = (y * probeW + x) * ch;
          const r = px[idx];
          const g = px[idx + 1];
          const b = px[idx + 2];
          if (r < 240 || g < 240 || b < 240) {
            nonWhite += 1;
          }
        }
        colInk[x] = nonWhite;
      }
      const inkThreshold = Math.max(2, Math.floor(probeH * 0.025));
      const segments: { start: number; end: number }[] = [];
      let inSeg = false;
      let segStart = 0;
      for (let x = 0; x < probeW; x++) {
        const active = colInk[x] >= inkThreshold;
        if (active && !inSeg) {
          inSeg = true;
          segStart = x;
        } else if (!active && inSeg) {
          inSeg = false;
          if (x - segStart >= Math.max(8, probeW * 0.06)) {
            segments.push({ start: segStart, end: x });
          }
        }
      }
      if (inSeg && probeW - segStart >= Math.max(8, probeW * 0.06)) {
        segments.push({ start: segStart, end: probeW });
      }

      if (segments.length >= 2 && segments.length <= 6) {
        const pickIdx = isBack
          ? segments.length - 1
          : isSide
            ? Math.min(segments.length - 1, segments.length >= 4 ? 2 : 1)
            : isThreeQuarter
              ? Math.min(segments.length - 1, 1)
              : 0;
        const seg = segments[pickIdx];
        const padPx = Math.round(probeW * 0.015);
        const sx = Math.max(0, seg.start - padPx);
        const ex = Math.min(probeW, seg.end + padPx);
        cropLeft = Math.floor((sx / probeW) * w);
        cropWidth = Math.max(1, Math.min(w - cropLeft, Math.ceil(((ex - sx) / probeW) * w)));

        let topY = probeH;
        let botY = 0;
        for (let y = 0; y < probeH; y++) {
          let rowNonWhite = 0;
          for (let x = sx; x < ex; x++) {
            const idx = (y * probeW + x) * ch;
            if (px[idx] < 240 || px[idx + 1] < 240 || px[idx + 2] < 240) rowNonWhite += 1;
          }
          if (rowNonWhite >= 2) {
            if (y < topY) topY = y;
            if (y > botY) botY = y;
          }
        }
        if (botY > topY + probeH * 0.2) {
          const figTop = Math.max(0, topY - Math.round(probeH * 0.02));
          const figBot = Math.min(probeH, botY + Math.round(probeH * 0.02));
          const figH = figBot - figTop;
          const usedH = isNonHuman
            ? figH
            : isCloseUp
              ? Math.round(figH * 0.42)
              : isMedium
                ? Math.round(figH * 0.65)
                : figH;
          cropTop = Math.max(0, Math.floor((figTop / probeH) * h));
          cropHeight = Math.max(1, Math.min(h - cropTop, Math.ceil((usedH / probeH) * h)));
        }
        smartSegmented = true;
      }
    } catch {
      smartSegmented = false;
    }

    if (!smartSegmented) {
      let leftRatio = 0;
      let widthRatio = 0.25;
      if (sheetLayout === "turnaround-3-expr") {
        if (isBack) {
          leftRatio = 0.43;
          widthRatio = 0.23;
        } else if (isSide || isThreeQuarter) {
          leftRatio = 0.21;
          widthRatio = 0.23;
        } else {
          leftRatio = 0;
          widthRatio = 0.23;
        }
      } else {
        if (isBack) {
          leftRatio = 0.73;
          widthRatio = 0.27;
        } else if (isSide) {
          leftRatio = 0.49;
          widthRatio = 0.25;
        } else if (isThreeQuarter) {
          leftRatio = 0.25;
          widthRatio = 0.25;
        } else {
          leftRatio = 0;
          widthRatio = 0.26;
        }
      }
      const heightRatio = isNonHuman ? 1.0 : isCloseUp ? 0.44 : isMedium ? 0.66 : 1.0;
      cropLeft = Math.max(0, Math.min(w - 1, Math.floor(w * leftRatio)));
      cropWidth = Math.max(1, Math.min(w - cropLeft, Math.floor(w * widthRatio)));
      cropTop = 0;
      cropHeight = Math.max(1, Math.min(h, Math.floor(h * heightRatio)));
    }

    const croppedBuf = await sharp(refImg.buffer)
      .extract({ left: cropLeft, top: cropTop, width: cropWidth, height: cropHeight })
      .jpeg({ quality: 92 })
      .toBuffer();

    return {
      ...refImg,
      entityType: resolvedEntityType,
      viewLabel: smartSegmented ? `${viewLabel} (SMART-CROP)` : viewLabel,
      buffer: croppedBuf,
      mimeType: "image/jpeg",
      filename: refImg.filename.replace(/\.[^.]+$/, "") + "_single.jpg",
    };
  } catch {
    return { ...refImg, entityType: resolvedEntityType, viewLabel };
  }
}

export async function extractCharacterFaceCrop(
  refImg: LoadedRefImage,
  sheetLayout?: string,
  entityType?: "human" | "dragon" | "creature" | "spirit",
): Promise<LoadedRefImage | null> {
  if (refImg.kind !== "character") return null;
  const resolvedEntityType = entityType || refImg.entityType || "human";
  if (resolvedEntityType !== "human") return null;

  try {
    const meta = await sharp(refImg.buffer).metadata();
    const w = meta.width || 0;
    const h = meta.height || 0;
    if (!w || !h || w < 64 || h < 64) return null;

    if (sheetLayout === "expressions-sheet") return null;
    const isWideSheet =
      w / h >= 1.25 || sheetLayout === "turnaround-4" || sheetLayout === "turnaround-3-expr";

    let left = 0;
    let width = w;
    let top = 0;
    let height = Math.floor(h * 0.44);

    if (isWideSheet) {
      const maxColW = sheetLayout === "turnaround-3-expr" ? Math.floor(w * 0.28) : Math.floor(w * 0.29);
      width = Math.max(40, maxColW);
      try {
        const probeW = Math.min(180, width);
        const probeH = Math.max(80, Math.round((h / width) * probeW));
        const { data: px, info } = await sharp(refImg.buffer)
          .extract({ left: 0, top: 0, width, height: h })
          .resize(probeW, probeH, { fit: "fill" })
          .removeAlpha()
          .raw()
          .toBuffer({ resolveWithObject: true });
        const ch = info.channels;
        let topY = probeH;
        let botY = 0;
        let minX = probeW;
        let maxX = 0;
        for (let y = 0; y < probeH; y++) {
          let rowInk = 0;
          for (let x = 0; x < probeW; x++) {
            const idx = (y * probeW + x) * ch;
            const lum = 0.299 * px[idx] + 0.587 * px[idx + 1] + 0.114 * px[idx + 2];
            if (lum < 238) {
              rowInk++;
              if (y < probeH * 0.38) {
                if (x < minX) minX = x;
                if (x > maxX) maxX = x;
              }
            }
          }
          if (rowInk >= Math.max(2, Math.floor(probeW * 0.04))) {
            if (y < topY) topY = y;
            if (y > botY) botY = y;
          }
        }
        if (botY > topY + probeH * 0.3) {
          const figH = botY - topY;
          const headTopPx = Math.max(0, Math.floor(((topY - probeH * 0.025) / probeH) * h));
          const headBotPx = Math.min(h, Math.ceil(((topY + figH * 0.27) / probeH) * h));
          top = headTopPx;
          height = Math.max(48, headBotPx - headTopPx);
          if (maxX > minX + 12) {
            const padX = Math.round((maxX - minX) * 0.28);
            const fx0 = Math.max(0, Math.floor(((minX - padX) / probeW) * width));
            const fx1 = Math.min(width, Math.ceil(((maxX + padX) / probeW) * width));
            left = fx0;
            width = Math.max(48, fx1 - fx0);
          }
        }
      } catch {
        width = Math.max(48, Math.floor(w * (sheetLayout === "turnaround-3-expr" ? 0.23 : 0.25)));
        height = Math.max(48, Math.floor(h * 0.34));
      }
    } else {
      height = Math.max(48, Math.floor(h * 0.46));
      left = Math.max(0, Math.floor(w * 0.1));
      width = Math.max(48, Math.floor(w * 0.8));
    }

    const faceBuf = await sharp(refImg.buffer)
      .extract({
        left: Math.max(0, Math.min(w - 1, left)),
        top: Math.max(0, Math.min(h - 1, top)),
        width: Math.max(1, Math.min(w - left, width)),
        height: Math.max(1, Math.min(h - top, height)),
      })
      .jpeg({ quality: 94 })
      .toBuffer();

    return {
      ...refImg,
      entityType: resolvedEntityType,
      viewLabel: "HIGH-RES FACE CROP",
      buffer: faceBuf,
      mimeType: "image/jpeg",
      filename: refImg.filename.replace(/\.[^.]+$/, "") + "_face.jpg",
    };
  } catch {
    return null;
  }
}

export async function extractCharacterTorsoOutfitCrop(angleRef: LoadedRefImage): Promise<LoadedRefImage> {
  if (angleRef.kind !== "character" || (angleRef.entityType && angleRef.entityType !== "human")) {
    return angleRef;
  }
  try {
    const meta = await sharp(angleRef.buffer).metadata();
    const w = meta.width || 0;
    const h = meta.height || 0;
    if (!w || !h || w < 80 || h < 120) return angleRef;
    const left = Math.max(0, Math.floor(w * 0.2));
    const width = Math.max(48, Math.min(w - left, Math.floor(w * 0.6)));
    const top = Math.max(0, Math.floor(h * 0.22));
    const height = Math.max(64, Math.min(h - top, Math.floor(h * 0.5)));
    const torsoBuf = await sharp(angleRef.buffer)
      .extract({ left, top, width, height })
      .jpeg({ quality: 92 })
      .toBuffer();
    return {
      ...angleRef,
      viewLabel: "TORSO OUTFIT SWATCH ONLY",
      buffer: torsoBuf,
      mimeType: "image/jpeg",
      filename: angleRef.filename.replace(/\.[^.]+$/, "") + "_outfit.jpg",
    };
  } catch {
    return angleRef;
  }
}

export function createImageGenerationPipeline(deps: ImagePipelineDeps) {
  const {
    rootDir,
    mediaDir,
    ensureDataDir,
    getAiClient,
    validateHttpBaseUrl,
    buildServerImageGuardrailsSuffix,
    parsePersistTarget,
    persistImageTargetToStore,
    saveCompressedMediaBuffer,
    verifySavedMediaUrl,
    loadQuotaLedger,
    getConfiguredProviderMap,
    parseRetryAfterMs,
    captureLiveRateLimitHeaders,
    recordProviderSuccess,
    recordProviderFailure,
    recordFailoverEvent,
    sendProviderError,
  } = deps;

  function loadSafeReferenceImage(
    rawUrl: unknown,
    kind: "character" | "environment" | "style" | "pose",
    label: string,
    index: number,
  ): LoadedRefImage | null {
    if (typeof rawUrl !== "string" || !rawUrl.trim()) return null;
    const trimmed = rawUrl.trim();
    const safeBase = `sifr_${kind}_${index}_${Date.now()}`;

    const dataMatch = trimmed.match(/^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=\s]+)$/i);
    if (dataMatch) {
      const mimeType = dataMatch[1].toLowerCase() === "image/jpg" ? "image/jpeg" : dataMatch[1].toLowerCase();
      const ext = mimeType.includes("png") ? "png" : mimeType.includes("webp") ? "webp" : "jpg";
      const buffer = Buffer.from(dataMatch[2].replace(/\s+/g, ""), "base64");
      if (buffer.byteLength === 0 || buffer.byteLength > 12 * 1024 * 1024) return null;
      return { name: label, kind, buffer, mimeType, filename: `${safeBase}.${ext}` };
    }

    const mediaMatch = trimmed.match(/^\/api\/media\/([a-f0-9]{16,64}\.(png|jpg|jpeg|webp|gif))$/i);
    if (mediaMatch) {
      ensureDataDir();
      const candidate = path.resolve(mediaDir, mediaMatch[1]);
      if (candidate.startsWith(mediaDir + path.sep) && fs.existsSync(candidate)) {
        const stat = fs.statSync(candidate);
        if (!stat.isFile() || stat.size > 16 * 1024 * 1024) return null;
        const ext = path.extname(candidate).toLowerCase();
        const mimeType =
          ext === ".png" ? "image/png" : ext === ".webp" ? "image/webp" : ext === ".gif" ? "image/gif" : "image/jpeg";
        return {
          name: label,
          kind,
          buffer: fs.readFileSync(candidate),
          mimeType,
          filename: `${safeBase}${ext || ".png"}`,
        };
      }
      return null;
    }

    const assetDirs = [
      path.resolve(rootDir, "src/assets"),
      path.resolve(rootDir, "public/assets"),
    ];
    const rel = trimmed.replace(/^\/+/, "");
    const cleanRel = rel.startsWith("src/assets/")
      ? rel.slice("src/assets/".length)
      : rel.startsWith("assets/")
        ? rel.slice("assets/".length)
        : null;
    if (cleanRel) {
      for (const dir of assetDirs) {
        const candidate = path.resolve(dir, cleanRel);
        if (candidate.startsWith(dir + path.sep) && fs.existsSync(candidate)) {
          const stat = fs.statSync(candidate);
          if (!stat.isFile() || stat.size > 12 * 1024 * 1024) return null;
          const ext = path.extname(candidate).toLowerCase();
          const mimeType =
            ext === ".png" ? "image/png" : ext === ".webp" ? "image/webp" : "image/jpeg";
          return {
            name: label,
            kind,
            buffer: fs.readFileSync(candidate),
            mimeType,
            filename: `${safeBase}${ext || ".png"}`,
          };
        }
      }
    }

    if (isAllowedCloudinaryUrl(trimmed)) {
      ensureDataDir();
      const urlHash = crypto.createHash("sha256").update(trimmed).digest("hex").slice(0, 24);
      const publicHashMatch = trimmed.match(/\/([a-f0-9]{16,64})\.(png|jpg|jpeg|webp|gif)(?:\?|$)/i);
      const candidateNames = [
        `${urlHash}.webp`,
        `${urlHash}.png`,
        `${urlHash}.jpg`,
        ...(publicHashMatch ? [`${publicHashMatch[1]}.${publicHashMatch[2].toLowerCase()}`] : []),
      ];
      for (const name of candidateNames) {
        const abs = path.resolve(mediaDir, name);
        if (abs.startsWith(mediaDir + path.sep) && fs.existsSync(abs)) {
          const stat = fs.statSync(abs);
          if (stat.isFile() && stat.size > 0 && stat.size <= 16 * 1024 * 1024) {
            const ext = path.extname(abs).toLowerCase();
            const mimeType =
              ext === ".png" ? "image/png" : ext === ".webp" ? "image/webp" : "image/jpeg";
            return {
              name: label,
              kind,
              buffer: fs.readFileSync(abs),
              mimeType,
              filename: `${safeBase}${ext || ".webp"}`,
            };
          }
        }
      }
    }
    return null;
  }

  async function loadSafeReferenceImageAsync(
    rawUrl: unknown,
    kind: "character" | "environment" | "style" | "pose",
    label: string,
    index: number,
  ): Promise<LoadedRefImage | null> {
    const syncHit = loadSafeReferenceImage(rawUrl, kind, label, index);
    if (syncHit) return syncHit;
    if (typeof rawUrl !== "string") return null;
    const trimmed = rawUrl.trim();
    if (!isAllowedCloudinaryUrl(trimmed)) return null;
    try {
      const resp = await fetch(trimmed);
      if (!resp.ok) return null;
      const ct = (resp.headers.get("content-type") || "").toLowerCase();
      if (!ct.startsWith("image/")) return null;
      const arrBuf = await resp.arrayBuffer();
      const buf = Buffer.from(arrBuf);
      if (buf.byteLength === 0 || buf.byteLength > 14 * 1024 * 1024) return null;
      const mimeType = ct.includes("png") ? "image/png" : ct.includes("webp") ? "image/webp" : "image/jpeg";
      const ext = mimeType === "image/png" ? "png" : mimeType === "image/webp" ? "webp" : "jpg";
      ensureDataDir();
      const urlHash = crypto.createHash("sha256").update(trimmed).digest("hex").slice(0, 24);
      const cachePath = path.resolve(mediaDir, `${urlHash}.${ext}`);
      if (cachePath.startsWith(mediaDir + path.sep) && !fs.existsSync(cachePath)) {
        const tmp = `${cachePath}.tmp`;
        fs.writeFileSync(tmp, buf);
        fs.renameSync(tmp, cachePath);
      }
      return {
        name: label,
        kind,
        buffer: buf,
        mimeType,
        filename: `sifr_${kind}_${index}_${Date.now()}.${ext}`,
      };
    } catch {
      return null;
    }
  }

  async function executeSingleImagePreview(
    reqBody: Record<string, unknown>,
    res: MinimalJsonResponder,
  ) {
    try {
      const {
        adapter,
        prompt,
        compactPrompt,
        negativePrompt,
        size,
        aspectRatio,
        modelOverride,
        characterReferences,
        environmentReference,
        subLandmarkReference,
        previousPanelReference,
        styleReference,
        propReference,
        poseReference,
        promptMode,
        comfyWorkflow,
        guardrails,
        cameraAngle,
        shotType,
        seed,
      } = reqBody ?? {};
      const resolvedSeed =
        typeof seed === "number" && Number.isFinite(seed) && seed >= 0
          ? Math.floor(seed)
          : undefined;
      const imgGuardrails = buildServerImageGuardrailsSuffix(guardrails);
      if (!prompt || typeof prompt !== "string") {
        return res.status(400).json({ error: "وصف اللوحة البصري مطلوب." });
      }
      const parsedTarget = parsePersistTarget(reqBody?.persistTarget);
      const isReferenceSheet =
        parsedTarget?.kind === "character-portrait" ||
        parsedTarget?.kind === "character-expressions" ||
        parsedTarget?.kind === "environment-ref" ||
        parsedTarget?.kind === "sub-landmark-ref" ||
        /TURNAROUND|MODEL SHEET|ISOLATED CHARACTER REFERENCE|LOCATION TURNAROUND|3-view architectural location reference|EXPRESSION SHEET/i.test(
          `${prompt} ${typeof compactPrompt === "string" ? compactPrompt : ""}`,
        );
      const subInput: RefImageInput | null =
        subLandmarkReference && typeof subLandmarkReference === "object"
          ? (subLandmarkReference as RefImageInput)
          : null;
      const prevPanelInput: RefImageInput | null =
        previousPanelReference && typeof previousPanelReference === "object"
          ? (previousPanelReference as RefImageInput)
          : null;
      const subCueSuffix = subInput?.name
        ? ` SUB_LANDMARK_LOCK: Match attached ${String(subInput.name)} structural geometry strictly.`
        : "";
      const prevCueSuffix = prevPanelInput
        ? ` SCENE_CONTINUITY_REF: Maintain identical background architecture, glass/door barriers, clothing state, lighting mood, and attire colors from previous scene panel reference — CONTINUITY ONLY: DO NOT copy camera angle, pose, or exact framing.`
        : "";
      const safePrompt = `${prompt}${subCueSuffix}${prevCueSuffix}${imgGuardrails.pos}`;
      const safeNegative = [
        String(negativePrompt || "text, speech bubbles, letters, watermark, signature"),
        ...(isReferenceSheet
          ? []
          : [
              "character sheet, turnaround sheet, model sheet, multiple views of same character, side-by-side lineup, duplicate character, split panel, collage",
            ]),
        imgGuardrails.neg,
      ]
        .filter(Boolean)
        .join(", ");
      const allowedSizes = new Set(["1024x1536", "1024x1024", "1536x1024"]);
      const resolvedSize = typeof size === "string" && allowedSizes.has(size) ? size : "1024x1536";

      const charInputs: RefImageInput[] = Array.isArray(characterReferences)
        ? characterReferences.slice(0, 3)
        : [];
      const envInput: RefImageInput | null =
        environmentReference && typeof environmentReference === "object" ? (environmentReference as RefImageInput) : null;
      const styleInput: RefImageInput | null =
        styleReference && typeof styleReference === "object" ? (styleReference as RefImageInput) : null;
      const propInput: RefImageInput | null =
        propReference && typeof propReference === "object" ? (propReference as RefImageInput) : null;
      const poseInput: RefImageInput | null =
        poseReference && typeof poseReference === "object" ? (poseReference as RefImageInput) : null;

      const rawLoadedCharRefs = (
        await Promise.all(
          charInputs.map(async (c, idx) => {
            const ref = await loadSafeReferenceImageAsync(
              c?.url,
              "character",
              String(c?.name || `شخصية ${idx + 1}`),
              idx,
            );
            return ref
              ? {
                  ref: { ...ref, screenSide: c?.screenSide } as LoadedRefImage,
                  sheetLayout: c?.sheetLayout as string | undefined,
                  entityType: c?.entityType,
                }
              : null;
          }),
        )
      ).filter(
        (
          x,
        ): x is {
          ref: LoadedRefImage;
          sheetLayout: string | undefined;
          entityType: RefImageInput["entityType"];
        } => x !== null,
      );

      const charRefPairs = await Promise.all(
        rawLoadedCharRefs.map(async ({ ref, sheetLayout, entityType }) => {
          const angleRef = await cropCharacterTurnaroundToSingleView(
            ref,
            sheetLayout,
            typeof cameraAngle === "string" ? cameraAngle : undefined,
            typeof shotType === "string" ? shotType : undefined,
            entityType,
          );
          const faceRef = await extractCharacterFaceCrop(ref, sheetLayout, entityType);
          return {
            angleRef: { ...angleRef, screenSide: ref.screenSide },
            faceRef: faceRef ? { ...faceRef, screenSide: ref.screenSide } : null,
          };
        }),
      );

      const providerCaps = resolveProviderCapabilities(
        typeof adapter === "string" ? adapter : "gemini-image",
        typeof modelOverride === "string" ? modelOverride : undefined,
      );
      const isPrecisionMode = promptMode !== "legacy" && !isReferenceSheet;
      const maxTotalRefs = adapter === "cloudflare-ai" || isPrecisionMode ? 4 : 6;
      const dropStandingBody = shouldDropStandingBodyRef({
        capabilities: providerCaps,
        shotType: typeof shotType === "string" ? shotType : undefined,
        action: safePrompt.slice(0, 360),
      });
      const effectiveCharPairs = await Promise.all(
        charRefPairs.map(async (pair, idx) => {
          if (
            idx === 0 &&
            charRefPairs.length === 1 &&
            pair.faceRef &&
            dropStandingBody &&
            adapter !== "gemini-image"
          ) {
            return {
              faceRef: pair.faceRef,
              angleRef: await extractCharacterTorsoOutfitCrop(pair.angleRef),
            };
          }
          return pair;
        }),
      );

      let loadedEnvRef = envInput
        ? await loadSafeReferenceImageAsync(envInput.url, "environment", String(envInput.name || "موقع المشهد"), 0)
        : null;

      if (loadedEnvRef && envInput) {
        const requestedAngle = resolveEnvironmentAngleForPanel(
          typeof shotType === "string" ? shotType : undefined,
          typeof cameraAngle === "string" ? cameraAngle : undefined,
          undefined,
          safePrompt.slice(0, 260),
          envInput.angleKey,
        );
        if (envInput.alreadySingleAngle) {
          loadedEnvRef = {
            ...loadedEnvRef,
            viewLabel: `LOCATION ${requestedAngle.toUpperCase()} VIEW`,
          };
        } else if (envInput.sheetMode === "multi-angle-sheet") {
          try {
            const split = await splitEnvironmentMultiAngleSheet(loadedEnvRef.buffer);
            const chosenBuf =
              requestedAngle === "reverse"
                ? split.reverse
                : requestedAngle === "depth"
                  ? split.depth
                  : split.establishing;
            loadedEnvRef = {
              ...loadedEnvRef,
              buffer: chosenBuf,
              mimeType: "image/jpeg",
              viewLabel: `LOCATION ${requestedAngle.toUpperCase()} VIEW`,
            };
          } catch (splitErr) {
            console.warn("Env multi-angle auto-crop fallback:", splitErr);
          }
        }
      }

      const loadedSubRef = subInput
        ? await loadSafeReferenceImageAsync(subInput.url, "environment", String(subInput.name || "معلم فرعي"), 1)
        : null;
      const loadedPrevPanelRef =
        prevPanelInput && (adapter === "gemini-image" || providerCaps.allowPrevPanelChaining)
          ? await loadSafeReferenceImageAsync(prevPanelInput.url, "style", "اللوحة السابقة في نفس المشهد", 0)
          : null;
      const loadedStyleRef =
        loadedPrevPanelRef ||
        (styleInput
          ? await loadSafeReferenceImageAsync(styleInput.url, "style", String(styleInput.name || "Art Style Reference"), 0)
          : null);
      const loadedPropRef = propInput
        ? await loadSafeReferenceImageAsync(propInput.url, "style", String(propInput.name || "مرجع المقتنى الرئيسي"), 0)
        : loadedSubRef
          ? { ...loadedSubRef, kind: "environment" as const, viewLabel: `SUB-LANDMARK (${String(subInput?.name || "ZONE")})` }
          : null;

      const loadedPoseRef: LoadedRefImage | null = poseInput
        ? await (async () => {
            const loaded = await loadSafeReferenceImageAsync(
              poseInput.url,
              "style",
              String(poseInput.name || "Character Pose Guide"),
              0,
            );
            return loaded
              ? {
                  ...loaded,
                  kind: "pose",
                  viewLabel: "BODY POSE SILHOUETTE ONLY",
                }
              : null;
          })()
        : null;

      const allLoadedRefs: LoadedRefImage[] = allocateReferenceSlots<LoadedRefImage>({
        charPairs: effectiveCharPairs,
        envRef: loadedEnvRef,
        propRef: loadedPropRef,
        styleRef: loadedStyleRef,
        maxTotalRefs,
        allowSecondSlotForLeadInMulti: adapter === "gemini-image" && !isPrecisionMode,
        allowStyleRef: adapter === "gemini-image" || providerCaps.allowPrevPanelChaining,
      });
      if (loadedSubRef && loadedPropRef && loadedPropRef !== loadedSubRef && allLoadedRefs.length < maxTotalRefs) {
        allLoadedRefs.push({
          ...loadedSubRef,
          viewLabel: `SUB-LANDMARK (${String(subInput?.name || "ZONE")})`,
        });
      }
      if (loadedPoseRef && allLoadedRefs.length < maxTotalRefs) {
        allLoadedRefs.push(loadedPoseRef);
      }

      if (adapter === "gemini-image") {
        const ai = getAiClient();
        const allowedImageModels = new Set([
          "gemini-3.1-flash-lite-image",
          "gemini-nano-banana-3",
          "gemini-3-pro-image",
        ]);
        const requestedModel = typeof modelOverride === "string" ? modelOverride.trim() : "";
        const targetImageModel = allowedImageModels.has(requestedModel)
          ? requestedModel
          : "gemini-3.1-flash-lite-image";

        const standardRatios = new Set([
          "1:1",
          "2:3",
          "3:2",
          "3:4",
          "4:3",
          "4:5",
          "5:4",
          "9:16",
          "16:9",
          "21:9",
        ]);
        const nanoOnlyRatios = new Set(["1:4", "1:8", "4:1", "8:1"]);
        let targetAspect =
          resolvedSize === "1024x1024" ? "1:1" : resolvedSize === "1536x1024" ? "16:9" : "2:3";
        if (typeof aspectRatio === "string") {
          const cand = aspectRatio.trim();
          if (standardRatios.has(cand)) {
            targetAspect = cand;
          } else if (nanoOnlyRatios.has(cand)) {
            targetAspect = targetImageModel === "gemini-nano-banana-3" ? cand : "9:16";
          }
        }

        const unifiedRefs: UnifiedRefDescriptor[] = allLoadedRefs.map((r) => ({
          kind: loadedPoseRef && r === loadedPoseRef ? "pose" : loadedPropRef && r === loadedPropRef ? "prop" : r.kind,
          name: r.name,
          viewLabel: r.viewLabel,
          entityType: r.entityType,
          isHeroProp: Boolean(loadedPropRef && r === loadedPropRef),
        }));
        const compiledGemini = compileProviderPrompt({
          adapter: "gemini-image",
          modelOverride: targetImageModel,
          rawPrompt: safePrompt,
          compactPrompt: typeof compactPrompt === "string" ? compactPrompt : undefined,
          negativePrompt: safeNegative,
          refs: unifiedRefs,
          isReferenceSheet,
          slotPrefix: "Ref",
        });
        const refNames = compiledGemini.refBindings;
        const fullPrompt =
          `${compiledGemini.prompt}${imgGuardrails.pos && !compiledGemini.prompt.includes(imgGuardrails.pos) ? ` ${imgGuardrails.pos.trim()}` : ""}`.trim();

        const inputPayload =
          allLoadedRefs.length > 0
            ? [
                ...allLoadedRefs.map((refImg) => ({
                  type: "image" as const,
                  data: refImg.buffer.toString("base64"),
                  mime_type: refImg.mimeType,
                })),
                { type: "text" as const, text: fullPrompt },
              ]
            : fullPrompt;

        const responseFormat =
          targetImageModel === "gemini-nano-banana-3" || targetImageModel === "gemini-3-pro-image"
            ? { type: "image" as const, aspect_ratio: targetAspect, image_size: "1K" }
            : { type: "image" as const, aspect_ratio: targetAspect };

        const interaction = await ai.interactions.create({
          model: targetImageModel,
          input: inputPayload,
          response_format: responseFormat,
          store: false,
        });

        let imgData = interaction.output_image?.data;
        let imgMime = interaction.output_image?.mime_type || "image/png";
        if (!imgData && Array.isArray(interaction.steps)) {
          for (const step of interaction.steps) {
            if (step.type === "model_output" && Array.isArray(step.content)) {
              for (const block of step.content) {
                if (block.type === "image" && block.data) {
                  imgData = block.data;
                  imgMime = block.mime_type || "image/png";
                  break;
                }
              }
            }
            if (imgData) break;
          }
        }

        if (!imgData) {
          return res.status(502).json({ error: "لم يُعد نموذج Gemini أي صورة صالحة لهذه اللوحة." });
        }
        const gemBuf = Buffer.from(imgData, "base64");
        const savedUrl = await saveCompressedMediaBuffer(gemBuf, imgMime);
        const verified = verifySavedMediaUrl(savedUrl);
        if (!verified.ok) {
          return res.status(502).json({ error: "فشل التحقق الفعلي من حفظ صورة Gemini على القرص." });
        }
        return res.json({
          imageUrl: savedUrl,
          verifiedBinarySaved: verified.ok,
          verifiedBytes: verified.bytes,
          model: targetImageModel,
          referencesUsed: {
            count: allLoadedRefs.length,
            mode: allLoadedRefs.length > 0 ? "multimodal-ref" : "text-only",
            names: refNames,
          },
        });
      }

      if (adapter === "cloudflare-ai") {
        const accountId = (process.env.CLOUDFLARE_ACCOUNT_ID || "").trim();
        const apiToken = (process.env.CLOUDFLARE_API_TOKEN || "").trim();
        if (!accountId || !apiToken) {
          return res.status(503).json({
            error:
              "حساب Cloudflare Workers AI غير مهيأ بعد. أضف CLOUDFLARE_ACCOUNT_ID و CLOUDFLARE_API_TOKEN في Settings > Secrets للحصول على 10,000 وحدة مجانية يوميًا بدون بطاقة.",
          });
        }
        if (!/^[a-zA-Z0-9_-]{8,64}$/.test(accountId)) {
          return res.status(400).json({ error: "صيغة CLOUDFLARE_ACCOUNT_ID غير صالحة." });
        }

        const allowedCfModels = new Set([
          "@cf/black-forest-labs/flux-2-klein-4b",
          "@cf/black-forest-labs/flux-1-schnell",
          "@cf/stabilityai/stable-diffusion-xl-base-1.0",
        ]);
        const requestedModel = typeof modelOverride === "string" ? modelOverride.trim() : "";
        const cfModel = allowedCfModels.has(requestedModel)
          ? requestedModel
          : "@cf/black-forest-labs/flux-2-klein-4b";

        const refNames = allLoadedRefs.map(
          (r) =>
            `${r.kind === "character" ? "شخصية" : r.kind === "pose" ? "وضعية" : "موقع"}: ${r.name}`,
        );
        const cfWidth = resolvedSize === "1536x1024" ? 1152 : resolvedSize === "1024x1024" ? 1024 : 768;
        const cfHeight = resolvedSize === "1536x1024" ? 768 : resolvedSize === "1024x1024" ? 1024 : 1152;
        const cfUrl = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/run/${cfModel}`;

        let cfResp: globalThis.Response;
        let refMode: "multi-ref-edit" | "prompt-fallback" | "text-only" = "text-only";

        if (cfModel === "@cf/black-forest-labs/flux-2-klein-4b") {
          const kleinRefs = allLoadedRefs.slice(0, 4);
          const kleinCaps = resolveProviderCapabilities("cloudflare-ai", cfModel);
          const compiledKlein = compileProviderPrompt({
            adapter: "cloudflare-ai",
            modelOverride: cfModel,
            rawPrompt: safePrompt,
            compactPrompt: typeof compactPrompt === "string" ? compactPrompt : undefined,
            negativePrompt: safeNegative,
            refs: kleinRefs.map((r) => ({
              kind:
                loadedPoseRef && r === loadedPoseRef
                  ? "pose"
                  : loadedPropRef && r === loadedPropRef
                    ? "prop"
                    : r.kind,
              name: r.name,
              viewLabel: r.viewLabel,
              entityType: r.entityType,
              isHeroProp: Boolean(loadedPropRef && r === loadedPropRef),
              screenSide: r.screenSide,
            })),
            isReferenceSheet,
            slotPrefix: kleinCaps.zeroBasedRefIndex ? "image" : "Image",
          });
          const maxRefPx = kleinCaps.maxRefDimensionPx || 512;
          const resizedKleinBuffers = await Promise.all(
            kleinRefs.map(async (refImg) => {
              try {
                const meta = await sharp(refImg.buffer).metadata();
                const w = meta.width || 0;
                const h = meta.height || 0;
                if (w > maxRefPx || h > maxRefPx) {
                  const resized = await sharp(refImg.buffer)
                    .resize(maxRefPx, maxRefPx, { fit: "inside", withoutEnlargement: true })
                    .png()
                    .toBuffer();
                  return { buffer: resized, mimeType: "image/png" };
                }
              } catch {
                // Fall back to original buffer if resize fails
              }
              return { buffer: refImg.buffer, mimeType: refImg.mimeType };
            }),
          );
          const form = new FormData();
          form.append("prompt", compiledKlein.prompt);
          form.append("width", String(cfWidth));
          form.append("height", String(cfHeight));
          if (resolvedSeed !== undefined) form.append("seed", String(resolvedSeed));
          resizedKleinBuffers.forEach((item, idx) => {
            form.append(
              `input_image_${idx}`,
              new Blob([new Uint8Array(item.buffer)], { type: item.mimeType }),
              kleinRefs[idx]?.filename || `ref-${idx}.png`,
            );
          });
          refMode = kleinRefs.length > 0 ? "multi-ref-edit" : "text-only";
          cfResp = await fetch(cfUrl, {
            method: "POST",
            headers: { Authorization: `Bearer ${apiToken}` },
            body: form,
          });
        } else {
          const compiledCf = compileProviderPrompt({
            adapter: "cloudflare-ai",
            modelOverride: cfModel,
            rawPrompt: safePrompt,
            compactPrompt: typeof compactPrompt === "string" ? compactPrompt : undefined,
            negativePrompt: safeNegative,
            refs: allLoadedRefs.map((r) => ({
              kind:
                loadedPoseRef && r === loadedPoseRef
                  ? "pose"
                  : loadedPropRef && r === loadedPropRef
                    ? "prop"
                    : r.kind,
              name: r.name,
              viewLabel: r.viewLabel,
              entityType: r.entityType,
              isHeroProp: Boolean(loadedPropRef && r === loadedPropRef),
            })),
            isReferenceSheet,
          });
          refMode = allLoadedRefs.length > 0 ? "prompt-fallback" : "text-only";
          const cfBody =
            cfModel === "@cf/black-forest-labs/flux-1-schnell"
              ? { prompt: compiledCf.prompt, steps: 6, ...(resolvedSeed !== undefined ? { seed: resolvedSeed } : {}) }
              : {
                  prompt: compiledCf.prompt,
                  negative_prompt: compiledCf.negative,
                  width: cfWidth,
                  height: cfHeight,
                  ...(resolvedSeed !== undefined ? { seed: resolvedSeed } : {}),
                };

          cfResp = await fetch(cfUrl, {
            method: "POST",
            headers: {
              Authorization: `Bearer ${apiToken}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify(cfBody),
          });
        }

        captureLiveRateLimitHeaders("cloudflare-ai", cfResp.headers);
        if (!cfResp.ok) {
          if (cfResp.status === 429 || cfResp.status === 402) {
            recordProviderFailure(
              "cloudflare-ai",
              "انتهت حصة Cloudflare اليومية (10,000 Neurons)",
              true,
              parseRetryAfterMs(cfResp.headers, 60 * 60 * 1000),
            );
            return res.status(cfResp.status).json({
              error: "انتهت حصة Cloudflare اليومية (10,000 Neurons) — تتجدد تلقائيًا غدًا.",
              creditExhausted: true,
            });
          }
          throw new Error(`UPSTREAM_${cfResp.status}`);
        }

        const contentType = cfResp.headers.get("content-type") || "";
        if (contentType.includes("application/json")) {
          const cfJson = (await cfResp.json()) as {
            success?: boolean;
            image?: string;
            result?: { image?: string };
          };
          const b64 = cfJson.result?.image || cfJson.image;
          if (!b64) {
            return res.status(502).json({ error: "لم يُعد Cloudflare Workers AI صورة صالحة." });
          }
          const savedCfUrl = await saveCompressedMediaBuffer(Buffer.from(b64, "base64"), "image/jpeg");
          const verified = verifySavedMediaUrl(savedCfUrl);
          if (!verified.ok) {
            return res.status(502).json({ error: "فشل التحقق الفعلي من حفظ صورة Cloudflare على القرص." });
          }
          return res.json({
            imageUrl: savedCfUrl,
            verifiedBinarySaved: verified.ok,
            verifiedBytes: verified.bytes,
            model: cfModel,
            referencesUsed: {
              count: allLoadedRefs.length,
              mode: refMode,
              names: refNames,
            },
          });
        }

        const pngBuf = Buffer.from(await cfResp.arrayBuffer());
        if (pngBuf.byteLength === 0) {
          return res.status(502).json({ error: "لم يُعد Cloudflare Workers AI بيانات صورة صالحة." });
        }
        const savedCfPngUrl = await saveCompressedMediaBuffer(pngBuf, "image/png");
        const verifiedPng = verifySavedMediaUrl(savedCfPngUrl);
        if (!verifiedPng.ok) {
          return res.status(502).json({ error: "فشل التحقق الفعلي من حفظ ملف صورة Cloudflare على القرص." });
        }
        return res.json({
          imageUrl: savedCfPngUrl,
          verifiedBinarySaved: verifiedPng.ok,
          verifiedBytes: verifiedPng.bytes,
          model: cfModel,
          referencesUsed: {
            count: allLoadedRefs.length,
            mode: refMode,
            names: refNames,
          },
        });
      }

      if (adapter === "pollinations-free") {
        const pollKey = (process.env.POLLINATIONS_API_KEY || "").trim();
        if (!pollKey) {
          return res.status(503).json({
            error:
              "مفتاح Pollinations غير مهيأ بعد. احصل على مفتاح مجاني من enter.pollinations.ai وأضف POLLINATIONS_API_KEY في Settings > Secrets.",
          });
        }
        const allowedPollModels = new Set(["flux", "zimage", "sana"]);
        const requestedModel = typeof modelOverride === "string" ? modelOverride.trim() : "";
        const pollModel = allowedPollModels.has(requestedModel) ? requestedModel : "flux";

        const refNames = allLoadedRefs.map((r) =>
          r.kind === "character"
            ? `${r.entityType && r.entityType !== "human" ? r.entityType : "شخصية"}: ${r.name}${r.viewLabel ? ` [${r.viewLabel}]` : ""}`
            : `موقع: ${r.name}`,
        );
        const compiledPoll = compileProviderPrompt({
          adapter: "pollinations-free",
          modelOverride: pollModel,
          rawPrompt: safePrompt,
          compactPrompt: typeof compactPrompt === "string" ? compactPrompt : undefined,
          negativePrompt: safeNegative,
          refs: allLoadedRefs.map((r) => ({
            kind: loadedPropRef && r === loadedPropRef ? "prop" : r.kind,
            name: r.name,
            viewLabel: r.viewLabel,
            entityType: r.entityType,
            isHeroProp: Boolean(loadedPropRef && r === loadedPropRef),
          })),
          isReferenceSheet,
        });
        const pollPrompt = compiledPoll.prompt;

        const pollW = resolvedSize === "1536x1024" ? 1152 : resolvedSize === "1024x1024" ? 1024 : 768;
        const pollH = resolvedSize === "1536x1024" ? 768 : resolvedSize === "1024x1024" ? 1024 : 1152;
        const pollUrl = `https://gen.pollinations.ai/image/${encodeURIComponent(
          pollPrompt,
        )}?model=${encodeURIComponent(pollModel)}&width=${pollW}&height=${pollH}&nologo=true${resolvedSeed !== undefined ? `&seed=${resolvedSeed}` : ""}`;

        const pollResp = await fetch(pollUrl, {
          method: "GET",
          headers: { Authorization: `Bearer ${pollKey}` },
        });
        if (!pollResp.ok) {
          if (pollResp.status === 402 || pollResp.status === 429) {
            return res.status(429).json({
              error: "انتهى رصيد Pollen المجاني في Pollinations أو تم تجاوز الحد — راجع enter.pollinations.ai أو بدّل إلى Cloudflare.",
            });
          }
          throw new Error(`UPSTREAM_${pollResp.status}`);
        }
        const imgMime = pollResp.headers.get("content-type")?.split(";")[0] || "image/jpeg";
        const imgBuf = Buffer.from(await pollResp.arrayBuffer());
        if (imgBuf.byteLength === 0) {
          return res.status(502).json({ error: "لم يُعد Pollinations صورة صالحة." });
        }
        const savedPollUrl = await saveCompressedMediaBuffer(imgBuf, imgMime);
        const verifiedPoll = verifySavedMediaUrl(savedPollUrl);
        return res.json({
          imageUrl: savedPollUrl,
          verifiedBinarySaved: verifiedPoll.ok,
          verifiedBytes: verifiedPoll.bytes,
          model: `pollinations/${pollModel}`,
          referencesUsed: {
            count: allLoadedRefs.length,
            mode: allLoadedRefs.length > 0 ? "prompt-fallback" : "text-only",
            names: refNames,
          },
        });
      }

      if (adapter === "a1111-webui") {
        const rawA1111Url = (process.env.A1111_WEBUI_URL || "").trim();
        if (!rawA1111Url) {
          return res.status(503).json({
            error:
              "خادم AUTOMATIC1111 WebUI غير مهيأ. أضف رابط الخادم (--api) في A1111_WEBUI_URL داخل Settings > Secrets.",
          });
        }
        const a1111Url = validateHttpBaseUrl(rawA1111Url);
        const a1111W = resolvedSize === "1536x1024" ? 1152 : resolvedSize === "1024x1024" ? 1024 : 768;
        const a1111H = resolvedSize === "1536x1024" ? 768 : resolvedSize === "1024x1024" ? 1024 : 1152;
        const compiledA1111 = compileProviderPrompt({
          adapter: "a1111-webui",
          modelOverride: typeof modelOverride === "string" ? modelOverride : undefined,
          rawPrompt: safePrompt,
          compactPrompt: typeof compactPrompt === "string" ? compactPrompt : undefined,
          negativePrompt: safeNegative,
          refs: allLoadedRefs.map((r) => ({
            kind: loadedPropRef && r === loadedPropRef ? "prop" : r.kind,
            name: r.name,
            viewLabel: r.viewLabel,
            entityType: r.entityType,
            isHeroProp: Boolean(loadedPropRef && r === loadedPropRef),
            screenSide: r.screenSide,
          })),
          isReferenceSheet,
          slotPrefix: "Ref",
        });

        const sidedChars = rawLoadedCharRefs
          .filter((x) => Boolean(x.ref.screenSide))
          .map((x) => ({
            side: x.ref.screenSide!,
            description: `${x.ref.name}${x.entityType && x.entityType !== "human" ? ` (${x.entityType})` : ""}`,
          }));

        const useRegional = !isReferenceSheet && sidedChars.length >= 2;
        const regionalCompiled = useRegional
          ? compileRegionalBreakPrompt({
              baseStyleScene: compiledA1111.prompt,
              regions: sidedChars,
            })
          : null;

        const alwaysonScripts: Record<string, unknown> = {
          ADetailer: {
            args: [
              true,
              false,
              {
                ad_model: "face_yolov8n.pt",
                ad_confidence: 0.35,
              },
              ...(/hand|hold|grasp|phone|watch|cup|sword|يمسك|هاتف|يد/.test(safePrompt.toLowerCase())
                ? [{ ad_model: "hand_yolov8n.pt", ad_confidence: 0.35 }]
                : []),
            ],
          },
        };

        if (useRegional && regionalCompiled) {
          alwaysonScripts["Regional Prompter"] = {
            args: [
              true,
              false,
              "Matrix",
              "Columns",
              "Mask",
              "Prompt",
              regionalCompiled.columnRatios,
              "0.2",
              false,
              false,
              false,
              "Attention",
              false,
              "0",
              "0",
              "0",
              "",
              true,
              false,
            ],
          };
        }

        if (allLoadedRefs[0]) {
          alwaysonScripts.ControlNet = {
            args: [
              {
                enabled: true,
                module: "canny",
                model: "None",
                weight: 0.65,
                image: allLoadedRefs[0].buffer.toString("base64"),
                resize_mode: "Crop and Resize",
                processor_res: 512,
                guidance_start: 0.0,
                guidance_end: 0.75,
              },
            ],
          };
        }

        const basePayload: Record<string, unknown> = {
          prompt: regionalCompiled ? regionalCompiled.prompt : compiledA1111.prompt,
          negative_prompt: compiledA1111.negative,
          width: a1111W,
          height: a1111H,
          steps: 26,
          cfg_scale: 6.5,
          sampler_name: "Euler a",
          ...(resolvedSeed !== undefined ? { seed: resolvedSeed } : {}),
          ...(typeof modelOverride === "string" && modelOverride.trim()
            ? { override_settings: { sd_model_checkpoint: modelOverride.trim() } }
            : {}),
        };

        let a1111Resp = await fetch(`${a1111Url}/sdapi/v1/txt2img`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...basePayload, alwayson_scripts: alwaysonScripts }),
        });

        if (!a1111Resp.ok && [400, 404, 422, 500].includes(a1111Resp.status)) {
          a1111Resp = await fetch(`${a1111Url}/sdapi/v1/txt2img`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(basePayload),
          });
        }

        if (!a1111Resp.ok) {
          throw new Error(`UPSTREAM_${a1111Resp.status}`);
        }
        const a1111Json = (await a1111Resp.json()) as { images?: string[] };
        const b64 = a1111Json.images?.[0];
        if (!b64) {
          return res.status(502).json({ error: "لم يُعد خادم AUTOMATIC1111 أي صورة صالحة." });
        }
        const cleanB64 = b64.includes(",") ? b64.split(",").pop() || b64 : b64;
        const savedA1111Url = await saveCompressedMediaBuffer(Buffer.from(cleanB64, "base64"), "image/png");
        const verifiedA1111 = verifySavedMediaUrl(savedA1111Url);
        return res.json({
          imageUrl: savedA1111Url,
          verifiedBinarySaved: verifiedA1111.ok,
          verifiedBytes: verifiedA1111.bytes,
          model: (typeof modelOverride === "string" && modelOverride.trim()) || "a1111-webui",
          referencesUsed: {
            count: allLoadedRefs.length,
            mode: useRegional ? "regional-break" : allLoadedRefs.length > 0 ? "controlnet-ref" : "text-only",
            names: compiledA1111.refBindings,
          },
        });
      }

      if (adapter === "comfyui") {
        const rawComfyUrl = (process.env.COMFYUI_URL || "").trim();
        if (!rawComfyUrl) {
          return res.status(503).json({
            error:
              "خادم ComfyUI غير مهيأ. بدّل مزود الصور إلى Cloudflare Workers AI أو Gemini Image من قائمة المزودين، أو ضع رابط خادم ComfyUI السحابي في COMFYUI_URL داخل Settings > Secrets.",
          });
        }
        const comfyUrl = validateHttpBaseUrl(rawComfyUrl);

        const uploadedNames: Record<string, string> = {};
        for (const refImg of allLoadedRefs) {
          const form = new FormData();
          form.append("image", new Blob([new Uint8Array(refImg.buffer)], { type: refImg.mimeType }), refImg.filename);
          form.append("overwrite", "true");
          const upResp = await fetch(`${comfyUrl}/upload/image`, { method: "POST", body: form });
          if (upResp.ok) {
            const upJson = (await upResp.json()) as { name?: string };
            if (upJson?.name) {
              uploadedNames[`${refImg.kind}:${refImg.name}`] = upJson.name;
            }
          }
        }

        const graph: Record<string, { class_type: string; inputs: Record<string, unknown> }> = {};
        if (comfyWorkflow && typeof comfyWorkflow === "object") {
          for (const [k, v] of Object.entries(comfyWorkflow as Record<string, unknown>)) {
            if (/^\d+$/.test(k) && v && typeof v === "object" && "class_type" in v && "inputs" in v) {
              const node = v as { class_type: string; inputs: Record<string, unknown> };
              graph[k] = {
                class_type: node.class_type,
                inputs: { ...node.inputs },
              };
            }
          }
        }

        if (Object.keys(graph).length === 0) {
          return res.status(400).json({ error: "تعذّر قراءة رسم عقد ComfyUI (Workflow Graph) للوحة." });
        }
        if (typeof modelOverride === "string" && modelOverride.trim() && graph["1"]?.inputs) {
          graph["1"].inputs.ckpt_name = modelOverride.trim();
        }
        const compiledComfy = compileProviderPrompt({
          adapter: "comfyui",
          modelOverride: typeof modelOverride === "string" ? modelOverride : undefined,
          rawPrompt: safePrompt,
          compactPrompt: typeof compactPrompt === "string" ? compactPrompt : undefined,
          negativePrompt: safeNegative,
          refs: allLoadedRefs.map((r) => ({
            kind:
              loadedPoseRef && r === loadedPoseRef
                ? "pose"
                : loadedPropRef && r === loadedPropRef
                  ? "prop"
                  : r.kind,
            name: r.name,
            viewLabel: r.viewLabel,
            entityType: r.entityType,
            isHeroProp: Boolean(loadedPropRef && r === loadedPropRef),
          })),
          isReferenceSheet,
          slotPrefix: "Ref",
        });
        if (graph["6"]?.inputs && typeof graph["6"].inputs.text === "string") {
          graph["6"].inputs.text = `${compiledComfy.prompt} ${graph["6"].inputs.text}`.slice(0, 3200);
        }
        if (graph["7"]?.inputs && typeof graph["7"].inputs.text === "string") {
          graph["7"].inputs.text = `${compiledComfy.negative}, ${graph["7"].inputs.text}`.slice(0, 1500);
        }

        const loadedCharRefs = allLoadedRefs.filter((r) => r.kind === "character");
        const char0Uploaded = loadedCharRefs[0]
          ? uploadedNames[`character:${loadedCharRefs[0].name}`]
          : undefined;
        const char1Uploaded = loadedCharRefs[1]
          ? uploadedNames[`character:${loadedCharRefs[1].name}`]
          : undefined;
        const envUploaded = loadedEnvRef
          ? uploadedNames[`environment:${loadedEnvRef.name}`]
          : undefined;

        if (graph["3"]?.inputs && char0Uploaded) {
          graph["3"].inputs.image = char0Uploaded;
        }
        if (graph["11"]?.inputs && char1Uploaded) {
          graph["11"].inputs.image = char1Uploaded;
        }
        if (graph["13"]?.inputs && envUploaded) {
          graph["13"].inputs.image = envUploaded;
        }

        if (!char0Uploaded && graph["8"]?.inputs) {
          graph["8"].inputs.model = ["1", 0];
          delete graph["2"];
          delete graph["3"];
          delete graph["4"];
          delete graph["11"];
          delete graph["12"];
          delete graph["13"];
          delete graph["14"];
        } else {
          if (!char1Uploaded && graph["12"]) {
            delete graph["11"];
            delete graph["12"];
            if (graph["14"]?.inputs) graph["14"].inputs.model = ["4", 0];
            else if (graph["8"]?.inputs) graph["8"].inputs.model = ["4", 0];
          }
          if (!envUploaded && graph["14"]) {
            delete graph["13"];
            delete graph["14"];
            if (graph["8"]?.inputs) {
              graph["8"].inputs.model = [char1Uploaded && graph["12"] ? "12" : "4", 0];
            }
          }
        }

        const clientId = `sifr-${Date.now()}`;
        const queueResp = await fetch(`${comfyUrl}/prompt`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ prompt: graph, client_id: clientId }),
        });
        if (!queueResp.ok) {
          throw new Error(`UPSTREAM_${queueResp.status}`);
        }
        const queued = (await queueResp.json()) as { prompt_id?: string };
        const promptId = queued?.prompt_id;
        if (!promptId) {
          return res.status(502).json({ error: "لم يُرجع ComfyUI معرّف مهمة (prompt_id)." });
        }

        let outputFile: { filename: string; subfolder?: string; type?: string } | null = null;
        for (let attempt = 0; attempt < 45; attempt++) {
          await new Promise((r) => setTimeout(r, 1000));
          const histResp = await fetch(`${comfyUrl}/history/${encodeURIComponent(promptId)}`);
          if (!histResp.ok) continue;
          const hist = (await histResp.json()) as Record<
            string,
            { outputs?: Record<string, { images?: { filename: string; subfolder?: string; type?: string }[] }> }
          >;
          const entry = hist[promptId];
          if (entry?.outputs) {
            for (const outNode of Object.values(entry.outputs)) {
              if (Array.isArray(outNode.images) && outNode.images[0]?.filename) {
                outputFile = outNode.images[0];
                break;
              }
            }
            if (outputFile) break;
          }
        }

        if (!outputFile) {
          return res.status(504).json({
            error: "استغرق خادم ComfyUI وقتًا أطول من المهلة (45 ثانية) — راجع قائمة الانتظار في ComfyUI.",
          });
        }

        const viewUrl = new URL(`${comfyUrl}/view`);
        viewUrl.searchParams.set("filename", outputFile.filename);
        if (outputFile.subfolder) viewUrl.searchParams.set("subfolder", outputFile.subfolder);
        viewUrl.searchParams.set("type", outputFile.type || "output");
        const imgResp = await fetch(viewUrl.toString());
        if (!imgResp.ok) {
          throw new Error(`UPSTREAM_${imgResp.status}`);
        }
        const outBuf = Buffer.from(await imgResp.arrayBuffer());
        const savedComfyUrl = await saveCompressedMediaBuffer(outBuf, "image/png");
        const verifiedComfy = verifySavedMediaUrl(savedComfyUrl);
        return res.json({
          imageUrl: savedComfyUrl,
          verifiedBinarySaved: verifiedComfy.ok,
          verifiedBytes: verifiedComfy.bytes,
          model: String(graph["1"]?.inputs?.ckpt_name || "ComfyUI IP-Adapter"),
          referencesUsed: {
            count: Object.keys(uploadedNames).length,
            mode: Object.keys(uploadedNames).length > 0 ? "ipadapter" : "text-only",
            names: Object.keys(uploadedNames),
          },
        });
      }

      const rawBaseUrl = (process.env.CUSTOM_IMAGE_BASE_URL || "").trim();
      const apiKey = (process.env.CUSTOM_IMAGE_API_KEY || "").trim();
      const model =
        (typeof modelOverride === "string" ? modelOverride.trim() : "") ||
        (process.env.CUSTOM_IMAGE_MODEL || "").trim();
      if (!rawBaseUrl || !model) {
        return res.status(503).json({
          error:
            "مزود الصور غير مهيأ بعد على الخادم. أضف CUSTOM_IMAGE_BASE_URL و CUSTOM_IMAGE_API_KEY و CUSTOM_IMAGE_MODEL في Settings > Secrets أو ملف .env، أو ارفع صورة اللوحة يدويًا.",
        });
      }
      const baseUrl = validateHttpBaseUrl(rawBaseUrl);

      const compiledCustom = compileProviderPrompt({
        adapter: "openai-compatible",
        modelOverride: model,
        rawPrompt: safePrompt,
        compactPrompt: typeof compactPrompt === "string" ? compactPrompt : undefined,
        negativePrompt: safeNegative,
        refs: allLoadedRefs.map((r) => ({
          kind:
            loadedPoseRef && r === loadedPoseRef
              ? "pose"
              : loadedPropRef && r === loadedPropRef
                ? "prop"
                : r.kind,
          name: r.name,
          viewLabel: r.viewLabel,
          entityType: r.entityType,
          isHeroProp: Boolean(loadedPropRef && r === loadedPropRef),
        })),
        isReferenceSheet,
        slotPrefix: "Ref",
      });
      const refNames = compiledCustom.refBindings;
      const fullPrompt = compiledCustom.prompt;

      let data: { data?: { b64_json?: string; url?: string }[] } | null = null;
      let referencesMode: "image-edit" | "prompt-fallback" | "text-only" = "text-only";

      if (allLoadedRefs.length > 0) {
        try {
          const editForm = new FormData();
          editForm.append("model", model);
          editForm.append("prompt", fullPrompt);
          editForm.append("size", resolvedSize);
          editForm.append("n", "1");
          editForm.append("response_format", "b64_json");
          if (allLoadedRefs.length === 1) {
            editForm.append(
              "image",
              new Blob([new Uint8Array(allLoadedRefs[0].buffer)], { type: allLoadedRefs[0].mimeType }),
              allLoadedRefs[0].filename,
            );
          } else {
            for (const refImg of allLoadedRefs) {
              editForm.append(
                "image[]",
                new Blob([new Uint8Array(refImg.buffer)], { type: refImg.mimeType }),
                refImg.filename,
              );
            }
          }
          const editHeaders: Record<string, string> = {};
          if (apiKey) editHeaders.Authorization = `Bearer ${apiKey}`;
          const editResp = await fetch(`${baseUrl}/images/edits`, {
            method: "POST",
            headers: editHeaders,
            body: editForm,
          });
          if (editResp.ok) {
            data = (await editResp.json()) as { data?: { b64_json?: string; url?: string }[] };
            referencesMode = "image-edit";
          } else if (![400, 404, 405, 422].includes(editResp.status)) {
            throw new Error(`UPSTREAM_${editResp.status}`);
          } else {
            referencesMode = "prompt-fallback";
          }
        } catch (editErr) {
          if (editErr instanceof Error && editErr.message.startsWith("UPSTREAM_")) {
            throw editErr;
          }
          referencesMode = "prompt-fallback";
        }
      }

      if (!data) {
        const headers: Record<string, string> = { "Content-Type": "application/json" };
        if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
        const resp = await fetch(`${baseUrl}/images/generations`, {
          method: "POST",
          headers,
          body: JSON.stringify({
            model,
            prompt: fullPrompt,
            n: 1,
            size: resolvedSize,
            response_format: "b64_json",
          }),
        });
        if (!resp.ok) {
          throw new Error(`UPSTREAM_${resp.status}`);
        }
        data = (await resp.json()) as { data?: { b64_json?: string; url?: string }[] };
      }

      const first = data?.data?.[0];
      if (first?.b64_json) {
        const savedOpenAiUrl = await saveCompressedMediaBuffer(Buffer.from(first.b64_json, "base64"), "image/png");
        const verifiedOpenAi = verifySavedMediaUrl(savedOpenAiUrl);
        return res.json({
          imageUrl: savedOpenAiUrl,
          verifiedBinarySaved: verifiedOpenAi.ok,
          verifiedBytes: verifiedOpenAi.bytes,
          model,
          referencesUsed: {
            count: allLoadedRefs.length,
            mode: referencesMode,
            names: refNames,
          },
        });
      }
      if (first?.url && /^https?:\/\//i.test(first.url)) {
        return res.json({
          imageUrl: first.url,
          model,
          referencesUsed: {
            count: allLoadedRefs.length,
            mode: referencesMode,
            names: refNames,
          },
        });
      }
      return res.status(502).json({ error: "لم يُعد مزود الصور أي بيانات صورة صالحة." });
    } catch (err) {
      sendProviderError(res, err);
    }
  }

  async function executeImagePreview(
    reqBody: Record<string, unknown>,
    res: MinimalJsonResponder,
  ) {
    const preferredAdapter = String(reqBody?.adapter || "gemini-image");
    const ledger = loadQuotaLedger();
    const configuredMap = getConfiguredProviderMap();
    const charRefs = Array.isArray(reqBody?.characterReferences)
      ? (reqBody.characterReferences as { name?: string }[])
      : [];
    const envRef =
      reqBody?.environmentReference && typeof reqBody.environmentReference === "object"
        ? (reqBody.environmentReference as { name?: string })
        : null;
    const styleRef =
      reqBody?.styleReference && typeof reqBody.styleReference === "object"
        ? (reqBody.styleReference as { name?: string })
        : null;
    const seedValue =
      typeof reqBody?.seed === "number" && Number.isFinite(reqBody.seed)
        ? reqBody.seed
        : undefined;
    const strictReferenceLock =
      reqBody?.strictReferenceLock !== false && charRefs.length > 0;

    const { queue, skippedExhausted, skippedNoRefSupport } = buildFailoverQueue(
      preferredAdapter,
      "image",
      configuredMap,
      ledger,
      {
        strictImageRefs: strictReferenceLock,
        modelByProvider: {
          [preferredAdapter]: typeof reqBody.modelOverride === "string" ? reqBody.modelOverride : undefined,
        },
      },
    );

    if (strictReferenceLock && queue.length === 0) {
      return res.status(429).json({
        error: `تم إيقاف التحويل التلقائي لحماية ملامح الشخصيات (القفل الصارم للمراجع مفعّل): لا يوجد مزود رسم متاح حالياً يدعم صور المراجع البصرية${skippedNoRefSupport.length > 0 ? ` (تم استبعاد ${skippedNoRefSupport.join("، ")} لأنه نصي فقط)` : ""}.`,
        code: "STRICT_REF_LOCK_NO_CANDIDATE",
        skippedExhausted,
        skippedNoRefSupport,
      });
    }

    const candidates = queue.length > 0 ? queue : [preferredAdapter];

    let lastStatus = 500;
    let lastPayload: Record<string, unknown> = { error: "تعذّر توليد الصورة عبر المزودات المتاحة." };
    let failedFrom: string | undefined = skippedExhausted.includes(preferredAdapter)
      ? preferredAdapter
      : undefined;
    let failedReason: string | undefined = skippedExhausted.includes(preferredAdapter)
      ? "المزود الأساسي في فترة تبريد حقيقية بعد 429"
      : undefined;

    for (let i = 0; i < candidates.length; i++) {
      const adapter = candidates[i];
      if (
        strictReferenceLock &&
        adapter !== preferredAdapter &&
        !isImageRefCapableAdapter(adapter, adapter === preferredAdapter ? (reqBody.modelOverride as string | undefined) : undefined)
      ) {
        continue;
      }
      let statusCode = 200;
      let payload: Record<string, unknown> = {};
      const collector: MinimalJsonResponder = {
        status(c: number) {
          statusCode = c;
          return this;
        },
        json(d: unknown) {
          payload = (d && typeof d === "object" ? d : {}) as Record<string, unknown>;
          return payload;
        },
      };

      const attemptBody: Record<string, unknown> = {
        ...reqBody,
        adapter,
        modelOverride: adapter === preferredAdapter ? reqBody.modelOverride : undefined,
        characterReferences: reqBody.characterReferences,
        environmentReference: reqBody.environmentReference,
        styleReference: reqBody.styleReference,
        prompt: reqBody.prompt,
        compactPrompt: reqBody.compactPrompt,
        negativePrompt: reqBody.negativePrompt,
        seed: seedValue,
      };

      await executeSingleImagePreview(attemptBody, collector);
      lastStatus = statusCode;
      lastPayload = payload;

      if (statusCode < 400 && typeof payload.imageUrl === "string") {
        recordProviderSuccess(adapter, String(payload.model || adapter));
        const refInfo = payload.referencesUsed as { count?: number; mode?: string } | undefined;
        const actualIdentityLockKept =
          charRefs.length === 0
            ? false
            : Number(refInfo?.count || 0) > 0 && isReferenceVisualMode(refInfo?.mode);
        const actualSummary = buildIdentityLockSummary({
          styleName: styleRef?.name || (reqBody?.styleReference ? "مقفل" : undefined),
          characterNames: charRefs.map((c) => String(c?.name || "")).filter(Boolean),
          environmentName: envRef?.name,
          seed: seedValue,
          hasCharacterRefs: charRefs.length > 0,
          refMode: refInfo?.mode,
        });

        const persistTarget = parsePersistTarget(reqBody?.persistTarget);
        const persisted = persistTarget
          ? persistImageTargetToStore(
              persistTarget,
              String(payload.imageUrl),
              typeof payload.model === "string" ? payload.model : adapter,
            )
          : { persisted: false };

        if (failedFrom && failedFrom !== adapter) {
          recordFailoverEvent({
            kind: "image",
            fromProvider: failedFrom,
            toProvider: adapter,
            reason: failedReason || "تحويل تلقائي بعد نفاد الحصة",
            identityLockKept: actualIdentityLockKept,
            identitySummary: actualSummary,
          });
          return res.status(200).json({
            ...payload,
            adapterUsed: adapter,
            failoverUsed: true,
            failoverFrom: failedFrom,
            failoverReason: failedReason,
            identityLockKept: actualIdentityLockKept,
            identitySummary: actualSummary,
            persisted: persisted.persisted,
            storeRevision: persisted.revision,
          });
        }
        return res.status(200).json({
          ...payload,
          adapterUsed: adapter,
          identityLockKept: actualIdentityLockKept,
          identitySummary: actualSummary,
          persisted: persisted.persisted,
          storeRevision: persisted.revision,
        });
      }

      const errText = String(payload.error || `UPSTREAM_${statusCode}`);
      const quotaHit = statusCode === 429 || statusCode === 402 || isQuotaOrRateLimitError(errText);
      const notConfigured = statusCode === 503;
      recordProviderFailure(adapter, errText, quotaHit);

      if (i < candidates.length - 1 && (quotaHit || notConfigured)) {
        failedFrom = failedFrom || adapter;
        failedReason = quotaHit
          ? `تجاوز حصة الرسم أو حد الطلبات (${statusCode})`
          : "مزود الرسم الأساسي غير مهيأ";
        continue;
      }

      return res.status(statusCode).json(payload);
    }

    return res.status(lastStatus).json(lastPayload);
  }

  async function generateImageDirectForAutomation(
    body: Record<string, unknown>,
  ): Promise<DirectImageResult> {
    let statusCode = 200;
    let payload: Record<string, unknown> = {};
    const collector: MinimalJsonResponder = {
      status(c: number) {
        statusCode = c;
        return this;
      },
      json(d: unknown) {
        payload = (d && typeof d === "object" ? d : {}) as Record<string, unknown>;
        return payload;
      },
    };
    await executeImagePreview(body, collector);
    if (statusCode >= 400 || typeof payload.imageUrl !== "string") {
      throw new Error(String(payload.error || `IMAGE_GEN_FAILED_${statusCode}`));
    }
    const refInfo = (payload.referencesUsed && typeof payload.referencesUsed === "object"
      ? payload.referencesUsed
      : undefined) as { count?: number; mode?: string } | undefined;
    return {
      imageUrl: payload.imageUrl,
      model: String(payload.model || body.adapter || "image"),
      adapterUsed: typeof payload.adapterUsed === "string" ? payload.adapterUsed : undefined,
      referenceModeUsed: typeof refInfo?.mode === "string" ? refInfo.mode : undefined,
      referenceCountUsed: typeof refInfo?.count === "number" ? refInfo.count : undefined,
      identityLockKept:
        typeof payload.identityLockKept === "boolean" ? payload.identityLockKept : undefined,
    };
  }

  return {
    loadSafeReferenceImage,
    loadSafeReferenceImageAsync,
    executeImagePreview,
    generateImageDirectForAutomation,
  };
}
