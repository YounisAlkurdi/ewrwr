import type {
  DialogueBubble,
  ScreenOverlaySpec,
  StoryboardPanel,
} from "../types/studio";

export type RgbTuple = [number, number, number];

export interface CharacterColorHint {
  id: string;
  name: string;
  portraitUrl?: string;
  visualHint?: string;
}

export interface DetectedFaceZone {
  xPct: number; // center 0-100
  yPct: number; // center 0-100
  wPct: number;
  hPct: number;
  side: "left" | "center" | "right";
  score: number;
  hairRgb?: RgbTuple;
  torsoRgb?: RgbTuple;
}

export interface PanelPlacementAnalysis {
  panelId: string;
  mode: "local" | "batch-ai";
  faces: DetectedFaceZone[];
  characterCountEstimate: number;
  adjustedBubblesCount: number;
  adjustedOverlaysCount: number;
  skippedUserMovedCount: number;
  warnings: string[];
  bubbles: DialogueBubble[];
  screenOverlays?: ScreenOverlaySpec[];
}

export interface BatchAuditResult {
  panelResults: Array<{
    panelId: string;
    orderIndex: number;
    mode: "local" | "batch-ai";
    faces: DetectedFaceZone[];
    characterCountEstimate: number;
    adjustedBubblesCount: number;
    warnings: string[];
    bubbles: DialogueBubble[];
    screenOverlays?: ScreenOverlaySpec[];
  }>;
  totalPanelsChecked: number;
  totalAdjustedBubbles: number;
  multiCharacterPanels: number;
  warnings: string[];
}

const SAMPLE_W = 96;
const SAMPLE_H = 128;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function estimateBubbleHeightPct(b: DialogueBubble, aspectRatio = 0.72): number {
  const txt = (b.text || "").trim();
  const widthPct = Math.max(20, Math.min(82, b.widthPercent || 44));
  const charsPerLine = Math.max(10, Math.round(widthPct * 0.52));
  const lines = Math.max(1, Math.ceil(txt.length / charsPerLine));
  const baseLinePct = b.fontSize === "lg" ? 6.2 : b.fontSize === "sm" ? 4.3 : 5.2;
  return clamp((lines * baseLinePct + 6.5) * (aspectRatio < 0.65 ? 0.88 : aspectRatio > 1.2 ? 1.25 : 1), 10, 34);
}

function boxOverlapArea(
  a: { x: number; y: number; w: number; h: number },
  b: { x: number; y: number; w: number; h: number },
): number {
  const ox = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
  const oy = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  return ox * oy;
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    const timer = window.setTimeout(() => reject(new Error("image-timeout")), 7000);
    img.onload = () => {
      window.clearTimeout(timer);
      resolve(img);
    };
    img.onerror = () => {
      window.clearTimeout(timer);
      reject(new Error("image-load-error"));
    };
    img.src = src;
  });
}

const charSignatureCache = new Map<string, { hair: RgbTuple | null; torso: RgbTuple | null }>();

function rgbDist(a: RgbTuple, b: RgbTuple): number {
  const dr = a[0] - b[0];
  const dg = a[1] - b[1];
  const db = a[2] - b[2];
  return Math.sqrt(dr * dr * 0.3 + dg * dg * 0.59 + db * db * 0.11);
}

function parseColorKeywords(text: string): RgbTuple | null {
  const t = (text || "").toLowerCase();
  if (/رمادي|فضي|grey|gray|silver|ash/.test(t)) return [145, 148, 154];
  if (/أشقر|ذهبي|blonde|blond|gold/.test(t)) return [214, 182, 108];
  if (/جملي|بيج|كراميل|camel|tan|beige|khaki/.test(t)) return [184, 146, 98];
  if (/بني|كستنائي|brown|brunette|chestnut/.test(t)) return [96, 68, 48];
  if (/أحمر|قرمزي|عنابي|red|crimson|auburn|maroon/.test(t)) return [156, 52, 48];
  if (/أزرق|كحلي|سماوي|blue|navy|cyan/.test(t)) return [58, 92, 148];
  if (/أخضر|زيتي|green|olive|emerald/.test(t)) return [62, 112, 74];
  if (/بنفسجي|أرجواني|purple|violet/.test(t)) return [114, 72, 140];
  if (/أبيض|ثلجي|white|snow/.test(t)) return [228, 230, 234];
  if (/أسود|داكن|black|dark/.test(t)) return [36, 36, 42];
  return null;
}

function sampleAvgRgb(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  x0Pct: number,
  y0Pct: number,
  x1Pct: number,
  y1Pct: number,
  excludeSkin?: boolean,
): RgbTuple | undefined {
  const x0 = clamp(Math.floor((x0Pct / 100) * w), 0, w - 1);
  const x1 = clamp(Math.ceil((x1Pct / 100) * w), x0 + 1, w);
  const y0 = clamp(Math.floor((y0Pct / 100) * h), 0, h - 1);
  const y1 = clamp(Math.ceil((y1Pct / 100) * h), y0 + 1, h);
  let rs = 0;
  let gs = 0;
  let bs = 0;
  let count = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const idx = (y * w + x) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const a = data[idx + 3];
      if (a < 180) continue;
      if (excludeSkin && r > 170 && g > 130 && b > 105 && r - b > 12 && r - b < 95) continue;
      rs += r;
      gs += g;
      bs += b;
      count += 1;
    }
  }
  if (count < 4) return undefined;
  return [Math.round(rs / count), Math.round(gs / count), Math.round(bs / count)];
}

async function resolveCharacterSignature(
  profile: CharacterColorHint,
): Promise<{ hair: RgbTuple | null; torso: RgbTuple | null }> {
  const cacheKey = `${profile.id}:${profile.portraitUrl || ""}:${profile.visualHint || ""}`;
  const cached = charSignatureCache.get(cacheKey);
  if (cached) return cached;

  let hair: RgbTuple | null = null;
  let torso: RgbTuple | null = null;
  if (profile.portraitUrl) {
    try {
      const img = await loadImageElement(profile.portraitUrl);
      const pw = 48;
      const ph = 64;
      const c = document.createElement("canvas");
      c.width = pw;
      c.height = ph;
      const ctx = c.getContext("2d", { willReadFrequently: true });
      if (ctx) {
        ctx.drawImage(img, 0, 0, pw, ph);
        const { data } = ctx.getImageData(0, 0, pw, ph);
        hair = sampleAvgRgb(data, pw, ph, 26, 8, 74, 28, true) || null;
        torso = sampleAvgRgb(data, pw, ph, 20, 62, 80, 92, true) || null;
      }
    } catch {
      // Fallback to text keyword hint below
    }
  }
  if (!hair && profile.visualHint) {
    hair = parseColorKeywords(profile.visualHint);
  }
  if (!torso && profile.visualHint) {
    const outfitPart = profile.visualHint.split(/outfit|jacket|coat|blazer|سترة|معطف|قميص/i)[1] || "";
    torso = parseColorKeywords(outfitPart);
  }
  const result = { hair, torso };
  charSignatureCache.set(cacheKey, result);
  return result;
}

/**
 * Pure local browser pixel analyzer (100% free, zero API cost).
 * Combines edge density, eye/glasses horizontal contrast (works in night/blue lighting),
 * anime skin-tone clusters, and hair/torso RGB sampling for identity-aware tail aiming.
 */
async function analyzeImagePixelsLocally(
  imageUrl: string,
  expectedCharCount: number,
): Promise<{
  energy: Float32Array;
  skin: Float32Array;
  faces: DetectedFaceZone[];
  aspectRatio: number;
}> {
  const energy = new Float32Array(SAMPLE_W * SAMPLE_H);
  const skin = new Float32Array(SAMPLE_W * SAMPLE_H);
  const horizEdge = new Float32Array(SAMPLE_W * SAMPLE_H);
  let rgbaData: Uint8ClampedArray | null = null;

  let aspectRatio = 0.72;
  try {
    const img = await loadImageElement(imageUrl);
    if (img.naturalWidth > 0 && img.naturalHeight > 0) {
      aspectRatio = img.naturalWidth / img.naturalHeight;
    }
    const canvas = document.createElement("canvas");
    canvas.width = SAMPLE_W;
    canvas.height = SAMPLE_H;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("no-2d-ctx");
    ctx.drawImage(img, 0, 0, SAMPLE_W, SAMPLE_H);
    const { data } = ctx.getImageData(0, 0, SAMPLE_W, SAMPLE_H);
    rgbaData = data;

    const lum = new Float32Array(SAMPLE_W * SAMPLE_H);
    for (let i = 0; i < SAMPLE_W * SAMPLE_H; i++) {
      const r = data[i * 4];
      const g = data[i * 4 + 1];
      const b = data[i * 4 + 2];
      lum[i] = 0.299 * r + 0.587 * g + 0.114 * b;

      // Broad anime skin-tone detector covering warm, pale, and cool/blue-tinted night scenes
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const sat = maxC - minC;
      const isWarmSkin =
        r > 125 &&
        g > 88 &&
        b > 65 &&
        r >= g - 10 &&
        g >= b - 14 &&
        r - b > 10 &&
        r - b < 118 &&
        sat > 10;
      const isCoolPaleSkin =
        r > 155 &&
        g > 142 &&
        b > 132 &&
        Math.abs(r - g) < 28 &&
        r - b >= -8 &&
        r - b < 55 &&
        sat < 62;
      skin[i] = isWarmSkin ? 1.0 : isCoolPaleSkin ? 0.72 : 0;
    }

    for (let y = 1; y < SAMPLE_H - 1; y++) {
      for (let x = 1; x < SAMPLE_W - 1; x++) {
        const idx = y * SAMPLE_W + x;
        const gx = Math.abs(lum[idx + 1] - lum[idx - 1]);
        const gy = Math.abs(lum[idx + SAMPLE_W] - lum[idx - SAMPLE_W]);
        energy[idx] = Math.min(1, (gx + gy) / 110);
        // Eyes/brows/glasses show strong horizontal-band vertical luminance change
        horizEdge[idx] = Math.min(1, gy / 65);
      }
    }
  } catch {
    const faces = buildFallbackFaces(expectedCharCount);
    return { energy, skin, faces, aspectRatio };
  }

  // Sliding window clustering for face/head candidates in the upper/mid 82% of the frame
  const winW = 14;
  const winH = 18;
  const candidates: Array<{ cx: number; cy: number; score: number }> = [];
  for (let y = 8; y < Math.floor(SAMPLE_H * 0.82) - winH; y += 5) {
    for (let x = 4; x < SAMPLE_W - winW - 4; x += 5) {
      let skinSum = 0;
      let edgeSum = 0;
      let eyeBandSum = 0;
      let darkEdgeTop = 0;
      const area = winW * winH;
      for (let wy = 0; wy < winH; wy++) {
        for (let wx = 0; wx < winW; wx++) {
          const i = (y + wy) * SAMPLE_W + (x + wx);
          skinSum += skin[i];
          edgeSum += energy[i];
          if (wy < winH * 0.42) darkEdgeTop += energy[i];
          if (wy >= winH * 0.35 && wy <= winH * 0.68) eyeBandSum += horizEdge[i];
        }
      }
      const skinRatio = skinSum / area;
      const edgeRatio = edgeSum / area;
      const eyeBandRatio = eyeBandSum / (area * 0.33);
      const hairContourRatio = darkEdgeTop / (area * 0.42);
      // Accept classic skin faces OR strongly contoured eye/hair faces in dark/blue scenes
      if ((skinRatio > 0.11 && edgeRatio > 0.07) || (skinRatio > 0.06 && eyeBandRatio > 0.24 && hairContourRatio > 0.18)) {
        const cx = ((x + winW / 2) / SAMPLE_W) * 100;
        const cy = ((y + winH / 2) / SAMPLE_H) * 100;
        const yPrior = cy >= 18 && cy <= 74 ? 1.18 : 0.82;
        const score =
          (skinRatio * 1.85 + eyeBandRatio * 0.68 + hairContourRatio * 0.52 + edgeRatio * 0.38) *
          yPrior;
        candidates.push({ cx, cy, score });
      }
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  const targetMax = Math.max(1, Math.min(4, expectedCharCount || 2));
  const picked: DetectedFaceZone[] = [];
  for (const c of candidates) {
    if (picked.length >= targetMax) break;
    const tooClose = picked.some(
      (f) => Math.abs(f.xPct - c.cx) < 20 && Math.abs(f.yPct - c.cy) < 22,
    );
    if (tooClose) continue;
    const hairRgb = rgbaData
      ? sampleAvgRgb(rgbaData, SAMPLE_W, SAMPLE_H, c.cx - 8, c.cy - 17, c.cx + 8, c.cy - 5, true)
      : undefined;
    const torsoRgb = rgbaData
      ? sampleAvgRgb(rgbaData, SAMPLE_W, SAMPLE_H, c.cx - 11, c.cy + 11, c.cx + 11, Math.min(96, c.cy + 30), true)
      : undefined;
    picked.push({
      xPct: Math.round(c.cx),
      yPct: Math.round(c.cy),
      wPct: 22,
      hPct: 24,
      side: c.cx < 38 ? "left" : c.cx > 62 ? "right" : "center",
      score: Math.round(c.score * 100) / 100,
      hairRgb,
      torsoRgb,
    });
  }

  if (picked.length === 0) {
    return {
      energy,
      skin,
      faces: buildFallbackFaces(expectedCharCount),
      aspectRatio,
    };
  }

  if (expectedCharCount >= 2 && picked.length === 1) {
    const f0 = picked[0];
    const oppX = f0.xPct < 50 ? clamp(100 - f0.xPct, 64, 82) : clamp(100 - f0.xPct, 18, 36);
    picked.push({
      xPct: Math.round(oppX),
      yPct: f0.yPct,
      wPct: 22,
      hPct: 24,
      side: oppX < 40 ? "left" : "right",
      score: 0.35,
      hairRgb: rgbaData
        ? sampleAvgRgb(rgbaData, SAMPLE_W, SAMPLE_H, oppX - 8, f0.yPct - 17, oppX + 8, f0.yPct - 5, true)
        : undefined,
      torsoRgb: rgbaData
        ? sampleAvgRgb(rgbaData, SAMPLE_W, SAMPLE_H, oppX - 11, f0.yPct + 11, oppX + 11, Math.min(96, f0.yPct + 30), true)
        : undefined,
    });
  }

  picked.sort((a, b) => a.xPct - b.xPct);
  return { energy, skin, faces: picked, aspectRatio };
}

function buildFallbackFaces(expectedCharCount: number): DetectedFaceZone[] {
  if (expectedCharCount <= 0) return [];
  if (expectedCharCount === 1) {
    return [{ xPct: 50, yPct: 44, wPct: 26, hPct: 28, side: "center", score: 0.25 }];
  }
  if (expectedCharCount === 2) {
    return [
      { xPct: 25, yPct: 46, wPct: 24, hPct: 26, side: "left", score: 0.25 },
      { xPct: 75, yPct: 46, wPct: 24, hPct: 26, side: "right", score: 0.25 },
    ];
  }
  return [
    { xPct: 20, yPct: 48, wPct: 22, hPct: 24, side: "left", score: 0.2 },
    { xPct: 50, yPct: 44, wPct: 22, hPct: 24, side: "center", score: 0.2 },
    { xPct: 80, yPct: 48, wPct: 22, hPct: 24, side: "right", score: 0.2 },
  ];
}

function scoreRegionQuietness(
  energy: Float32Array,
  skin: Float32Array,
  xPct: number,
  yPct: number,
  wPct: number,
  hPct: number,
): number {
  const x0 = clamp(Math.floor((xPct / 100) * SAMPLE_W), 0, SAMPLE_W - 1);
  const x1 = clamp(Math.ceil(((xPct + wPct) / 100) * SAMPLE_W), x0 + 1, SAMPLE_W);
  const y0 = clamp(Math.floor((yPct / 100) * SAMPLE_H), 0, SAMPLE_H - 1);
  const y1 = clamp(Math.ceil(((yPct + hPct) / 100) * SAMPLE_H), y0 + 1, SAMPLE_H);
  let cost = 0;
  let count = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = y * SAMPLE_W + x;
      cost += energy[i] * 1.15 + skin[i] * 2.6;
      count += 1;
    }
  }
  return count > 0 ? cost / count : 0.5;
}

function matchSpeakerToFace(
  speakerName: string,
  bubbleIndex: number,
  panel: StoryboardPanel,
  faces: DetectedFaceZone[],
  characterNamesById: Map<string, string>,
  signaturesById?: Map<string, { hair: RgbTuple | null; torso: RgbTuple | null }>,
): DetectedFaceZone | null {
  if (faces.length === 0) return null;
  if (faces.length === 1) return faces[0];

  const cleanSpeaker = (speakerName || "").trim().toLowerCase();
  const matchedCharId = panel.characterIds.find((cid) => {
    const nm = (characterNamesById.get(cid) || "").trim().toLowerCase();
    return nm && cleanSpeaker && (nm === cleanSpeaker || nm.includes(cleanSpeaker) || cleanSpeaker.includes(nm));
  });

  if (matchedCharId && panel.screenSides?.[matchedCharId]) {
    const preferredSide = panel.screenSides[matchedCharId];
    const sideMatch = faces.find((f) => f.side === preferredSide);
    if (sideMatch) return sideMatch;
  }

  // Identity-aware hair & torso color match against character portrait/hint (100% local, $0 cost)
  if (matchedCharId && signaturesById) {
    const sig = signaturesById.get(matchedCharId);
    if (sig && (sig.hair || sig.torso)) {
      let bestFace: DetectedFaceZone | null = null;
      let bestDist = Infinity;
      for (const f of faces) {
        let weightedSum = 0;
        let weight = 0;
        if (sig.hair && f.hairRgb) {
          weightedSum += rgbDist(sig.hair, f.hairRgb) * 0.65;
          weight += 0.65;
        }
        if (sig.torso && f.torsoRgb) {
          weightedSum += rgbDist(sig.torso, f.torsoRgb) * 0.35;
          weight += 0.35;
        }
        if (weight > 0) {
          const d = weightedSum / weight;
          if (d < bestDist) {
            bestDist = d;
            bestFace = f;
          }
        }
      }
      if (bestFace && bestDist < 125) {
        return bestFace;
      }
    }
  }

  if (matchedCharId) {
    const idx = panel.characterIds.indexOf(matchedCharId);
    if (idx >= 0) {
      return faces[idx % faces.length];
    }
  }

  // Fallback: alternate speakers cleanly right-to-left (Arabic manhwa reading order)
  const rtlFaces = [...faces].sort((a, b) => b.xPct - a.xPct);
  return rtlFaces[bubbleIndex % rtlFaces.length];
}

export async function autoPlacePanelBubblesLocally(
  panel: StoryboardPanel,
  options?: {
    characterNamesById?: Map<string, string>;
    characterProfiles?: CharacterColorHint[];
    respectUserMoved?: boolean;
  },
): Promise<PanelPlacementAnalysis> {
  const respectUserMoved = options?.respectUserMoved !== false;
  const charMap = options?.characterNamesById || new Map<string, string>();
  const bubbles = Array.isArray(panel.bubbles) ? panel.bubbles : [];
  const overlays = Array.isArray(panel.screenOverlays) ? panel.screenOverlays : [];
  const warnings: string[] = [];

  const signaturesById = new Map<string, { hair: RgbTuple | null; torso: RgbTuple | null }>();
  if (Array.isArray(options?.characterProfiles) && panel.characterIds.length >= 2) {
    const relevant = options!.characterProfiles!.filter((p) => panel.characterIds.includes(p.id));
    await Promise.all(
      relevant.map(async (prof) => {
        const sig = await resolveCharacterSignature(prof);
        signaturesById.set(prof.id, sig);
      }),
    );
  }

  if (bubbles.length === 0 && overlays.length === 0) {
    return {
      panelId: panel.id,
      mode: "local",
      faces: [],
      characterCountEstimate: panel.characterIds.length,
      adjustedBubblesCount: 0,
      adjustedOverlaysCount: 0,
      skippedUserMovedCount: 0,
      warnings,
      bubbles,
      screenOverlays: panel.screenOverlays,
    };
  }

  const expectedChars = Math.max(panel.characterIds.length, 0);
  const analysis = panel.imageUrl
    ? await analyzeImagePixelsLocally(panel.imageUrl, expectedChars)
    : {
        energy: new Float32Array(SAMPLE_W * SAMPLE_H),
        skin: new Float32Array(SAMPLE_W * SAMPLE_H),
        faces: buildFallbackFaces(expectedChars),
        aspectRatio: panel.panelFormat === "wide" ? 1.77 : panel.panelFormat === "square" ? 1 : 0.72,
      };

  const { energy, skin, faces, aspectRatio } = analysis;
  const occupied: Array<{ x: number; y: number; w: number; h: number }> = [];

  // Keep user-moved bubbles in place as obstacles first
  let skippedUserMovedCount = 0;
  for (const b of bubbles) {
    if (respectUserMoved && b.userMoved) {
      skippedUserMovedCount += 1;
      occupied.push({
        x: b.xPercent,
        y: b.yPercent,
        w: b.widthPercent || 42,
        h: estimateBubbleHeightPct(b, aspectRatio),
      });
    }
  }

  // Push non-clock screen overlays to clean corner slots away from faces
  let adjustedOverlaysCount = 0;
  const nextOverlays = overlays.map((ov, oIdx) => {
    const w = clamp(ov.widthPercent || 34, 18, 48);
    const h = ov.template === "clock" ? 14 : 18;
    const faceBoxes = faces.map((f) => ({
      x: f.xPct - f.wPct * 0.55,
      y: f.yPct - f.hPct * 0.55,
      w: f.wPct * 1.1,
      h: f.hPct * 1.1,
    }));
    const curBox = { x: ov.xPercent, y: ov.yPercent, w, h };
    const hitsFace = faceBoxes.some((fb) => boxOverlapArea(curBox, fb) > 18);
    if (!hitsFace && occupied.every((ob) => boxOverlapArea(curBox, ob) < 20)) {
      occupied.push(curBox);
      return ov;
    }

    const spots = [
      { x: clamp(97 - w, 4, 70), y: 4 + oIdx * 20 },
      { x: 4, y: 4 + oIdx * 20 },
      { x: clamp(97 - w, 4, 70), y: 74 },
      { x: 4, y: 74 },
    ];
    let best = spots[0];
    let bestScore = Infinity;
    for (const s of spots) {
      const box = { x: s.x, y: s.y, w, h };
      const facePenalty = faceBoxes.reduce((sum, fb) => sum + boxOverlapArea(box, fb) * 12, 0);
      const occPenalty = occupied.reduce((sum, ob) => sum + boxOverlapArea(box, ob) * 8, 0);
      const imgCost = scoreRegionQuietness(energy, skin, s.x, s.y, w, h) * 100;
      const total = facePenalty + occPenalty + imgCost;
      if (total < bestScore) {
        bestScore = total;
        best = s;
      }
    }
    occupied.push({ x: best.x, y: best.y, w, h });
    adjustedOverlaysCount += 1;
    return {
      ...ov,
      xPercent: Math.round(best.x),
      yPercent: Math.round(best.y),
    };
  });

  const faceBoxes = faces.map((f) => ({
    x: f.xPct - f.wPct * 0.56,
    y: f.yPct - f.hPct * 0.58,
    w: f.wPct * 1.12,
    h: f.hPct * 1.16,
  }));

  let adjustedBubblesCount = 0;
  const nextBubbles = bubbles.map((b, bIdx) => {
    if (respectUserMoved && b.userMoved) return b;
    if (b.kind === "sfx") return b;

    const w = clamp(
      b.widthPercent || (b.kind === "narration" ? 68 : faces.length >= 2 ? 42 : 52),
      26,
      b.kind === "narration" ? 84 : faces.length >= 2 ? 48 : 66,
    );
    const h = estimateBubbleHeightPct({ ...b, widthPercent: w }, aspectRatio);
    const targetFace =
      b.kind === "narration"
        ? null
        : matchSpeakerToFace(b.speaker, bIdx, panel, faces, charMap, signaturesById);

    // Generate candidate positions emphasizing quiet upper/lower/edge zones
    const yCandidates =
      b.kind === "narration"
        ? [3, 6, 78, 82]
        : [3, 6, 10, 14, 18, 66, 72, 78];
    const xCandidates =
      b.kind === "narration"
        ? [Math.round((100 - w) / 2), 6, clamp(94 - w, 4, 60)]
        : [
            4,
            clamp(96 - w, 4, 70),
            Math.round(clamp(50 - w / 2, 4, 96 - w)),
            targetFace ? Math.round(clamp(targetFace.xPct - w / 2, 3, 97 - w)) : 10,
            targetFace && targetFace.xPct < 50 ? 4 : clamp(96 - w, 4, 70),
          ];

    const seen = new Set<string>();
    let bestPos = { x: b.xPercent, y: b.yPercent };
    let bestScore = Infinity;

    for (const cy of yCandidates) {
      for (const cx of xCandidates) {
        const key = `${cx}:${cy}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const clampedX = clamp(cx, 3, 97 - w);
        const clampedY = clamp(cy, 3, Math.max(4, 94 - h));
        const box = { x: clampedX, y: clampedY, w, h };

        const facePenalty = faceBoxes.reduce((sum, fb) => sum + boxOverlapArea(box, fb) * 18, 0);
        const occPenalty = occupied.reduce((sum, ob) => sum + boxOverlapArea(box, ob) * 14, 0);
        const imgCost = scoreRegionQuietness(energy, skin, clampedX, clampedY, w, h) * 85;
        // Prefer bubbles above target speaker in classic vertical reading flow
        const readingOrderBonus = bIdx === 0 ? clampedY * 0.45 : Math.abs(clampedY - (6 + bIdx * 16)) * 0.25;
        const speakerProximity = targetFace
          ? Math.abs(clampedX + w / 2 - targetFace.xPct) * 0.52 +
            (clampedY + h < targetFace.yPct ? 0 : 16)
          : 0;

        const score = facePenalty + occPenalty + imgCost + readingOrderBonus + speakerProximity;
        if (score < bestScore) {
          bestScore = score;
          bestPos = { x: clampedX, y: clampedY };
        }
      }
    }

    const finalX = Math.round(bestPos.x);
    const finalY = Math.round(bestPos.y);
    occupied.push({ x: finalX, y: finalY, w, h });

    if (bestScore > 260) {
      warnings.push(`الفقاعة ${bIdx + 1} (${b.speaker || "سرد"}): مساحة مزدحمة — قد تحتاج سحباً يدوياً طفيفاً.`);
    }

    let tail: DialogueBubble["tail"] = b.tail || "none";
    let tailTargetX = b.tailTargetX;
    let tailTargetY = b.tailTargetY;

    if (b.kind !== "narration" && targetFace) {
      const bubbleCenterX = finalX + w / 2;
      const bubbleBottomY = finalY + h;
      const isBelow = finalY > targetFace.yPct;
      if (isBelow) {
        tail = targetFace.xPct < bubbleCenterX - 6 ? "top-left" : targetFace.xPct > bubbleCenterX + 6 ? "top-right" : "top-left";
        tailTargetX = Math.round(clamp(targetFace.xPct, 6, 94));
        tailTargetY = Math.round(clamp(targetFace.yPct + targetFace.hPct * 0.26, 10, 92));
      } else {
        tail = targetFace.xPct < bubbleCenterX - 8 ? "left" : targetFace.xPct > bubbleCenterX + 8 ? "right" : "center";
        tailTargetX = Math.round(clamp(targetFace.xPct, 6, 94));
        tailTargetY = Math.round(clamp(Math.max(bubbleBottomY + 4, targetFace.yPct - targetFace.hPct * 0.12), 12, 92));
      }
    }

    const moved =
      Math.abs(finalX - b.xPercent) > 2 ||
      Math.abs(finalY - b.yPercent) > 2 ||
      tailTargetX !== b.tailTargetX ||
      tailTargetY !== b.tailTargetY;
    if (moved) adjustedBubblesCount += 1;

    return {
      ...b,
      xPercent: finalX,
      yPercent: finalY,
      widthPercent: Math.round(w),
      tail,
      tailTargetX,
      tailTargetY,
      autoPlacedSource: "local" as const,
    };
  });

  if (expectedChars >= 2 && faces.length >= 2) {
    // Check that we don't leave tails aimed into empty middle gap
    for (let i = 0; i < nextBubbles.length; i++) {
      const nb = nextBubbles[i];
      if (nb.kind !== "narration" && typeof nb.tailTargetX === "number") {
        const nearest = faces.reduce((best, f) =>
          Math.abs(f.xPct - nb.tailTargetX!) < Math.abs(best.xPct - nb.tailTargetX!) ? f : best,
        );
        if (Math.abs(nearest.xPct - nb.tailTargetX) > 22) {
          warnings.push(`تحقق من اتجاه ذيل الفقاعة ${i + 1} (${nb.speaker || "حوار"}) نحو المتحدث الصحيح.`);
        }
      }
    }
  }

  return {
    panelId: panel.id,
    mode: "local",
    faces,
    characterCountEstimate: Math.max(faces.length, expectedChars),
    adjustedBubblesCount,
    adjustedOverlaysCount,
    skippedUserMovedCount,
    warnings,
    bubbles: nextBubbles,
    screenOverlays: overlays.length > 0 ? nextOverlays : undefined,
  };
}

/**
 * Stitches up to 16 rendered panels into ONE tiny numbered contact sheet PNG/JPEG dataURL
 * so a single lightweight LLM call can audit the entire chapter at ~1/13th the cost.
 */
export async function buildChapterContactSheetDataUrl(
  panels: StoryboardPanel[],
): Promise<{ dataUrl: string; includedPanelIds: string[]; cols: number; rows: number } | null> {
  const withImages = panels.filter((p) => Boolean(p.imageUrl)).slice(0, 16);
  if (withImages.length === 0) return null;

  const cols = withImages.length <= 4 ? 2 : withImages.length <= 9 ? 3 : 4;
  const rows = Math.ceil(withImages.length / cols);
  const cellW = 240;
  const cellH = 300;

  const canvas = document.createElement("canvas");
  canvas.width = cols * cellW;
  canvas.height = rows * cellH;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  ctx.fillStyle = "#0b0f19";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const includedPanelIds: string[] = [];
  for (let i = 0; i < withImages.length; i++) {
    const pan = withImages[i];
    const col = i % cols;
    const row = Math.floor(i / cols);
    const dx = col * cellW;
    const dy = row * cellH;

    try {
      const img = await loadImageElement(pan.imageUrl!);
      // Draw cover-fit inside cell
      const scale = Math.min(cellW / img.naturalWidth, cellH / img.naturalHeight);
      const dw = img.naturalWidth * scale;
      const dh = img.naturalHeight * scale;
      ctx.drawImage(img, dx + (cellW - dw) / 2, dy + (cellH - dh) / 2, dw, dh);
      includedPanelIds.push(pan.id);
    } catch {
      ctx.fillStyle = "#1e293b";
      ctx.fillRect(dx + 4, dy + 4, cellW - 8, cellH - 8);
      continue;
    }

    // Badge index label in corner for LLM reference
    ctx.fillStyle = "rgba(15, 23, 42, 0.88)";
    ctx.fillRect(dx + 6, dy + 6, 48, 26);
    ctx.strokeStyle = "#f59e0b";
    ctx.lineWidth = 2;
    ctx.strokeRect(dx + 6, dy + 6, 48, 26);
    ctx.fillStyle = "#fef3c7";
    ctx.font = "bold 15px monospace";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(`#${pan.orderIndex}`, dx + 30, dy + 19);

    ctx.strokeStyle = "rgba(148, 163, 184, 0.4)";
    ctx.lineWidth = 1;
    ctx.strokeRect(dx + 0.5, dy + 0.5, cellW - 1, cellH - 1);
  }

  if (includedPanelIds.length === 0) return null;
  return {
    dataUrl: canvas.toDataURL("image/jpeg", 0.72),
    includedPanelIds,
    cols,
    rows,
  };
}

/**
 * Full chapter bubble placement audit supporting zero-cost local mode (default),
 * single-call batch contact-sheet LLM audit, or hybrid mode (local + batch only if multi-character panels exist).
 */
export async function auditChapterBubbles(params: {
  panels: StoryboardPanel[];
  mode: "local" | "batch-ai" | "hybrid";
  characterNamesById: Map<string, string>;
  characterProfiles?: CharacterColorHint[];
  respectUserMoved?: boolean;
  signal?: AbortSignal;
}): Promise<BatchAuditResult> {
  const { panels, mode, characterNamesById, characterProfiles, respectUserMoved = true, signal } = params;
  const panelResults: BatchAuditResult["panelResults"] = [];
  const allWarnings: string[] = [];
  let totalAdjustedBubbles = 0;
  let multiCharacterPanels = 0;

  // Always start with the fast free local analyzer so every panel gets guaranteed coverage
  for (const pan of panels) {
    if (signal?.aborted) break;
    const localRes = await autoPlacePanelBubblesLocally(pan, {
      characterNamesById,
      characterProfiles,
      respectUserMoved,
    });
    if (localRes.characterCountEstimate >= 2) multiCharacterPanels += 1;
    totalAdjustedBubbles += localRes.adjustedBubblesCount;
    allWarnings.push(...localRes.warnings);
    panelResults.push({
      panelId: pan.id,
      orderIndex: pan.orderIndex,
      mode: "local",
      faces: localRes.faces,
      characterCountEstimate: localRes.characterCountEstimate,
      adjustedBubblesCount: localRes.adjustedBubblesCount,
      warnings: localRes.warnings,
      bubbles: localRes.bubbles,
      screenOverlays: localRes.screenOverlays,
    });
  }

  const shouldCallBatchAi =
    (mode === "batch-ai" || (mode === "hybrid" && multiCharacterPanels > 0)) &&
    panels.some((p) => Boolean(p.imageUrl) && (p.bubbles || []).length > 0);

  if (shouldCallBatchAi && !signal?.aborted) {
    try {
      const targetPanels =
        mode === "hybrid"
          ? panels.filter((p) => Boolean(p.imageUrl) && p.characterIds.length >= 2 && (p.bubbles || []).length > 0)
          : panels.filter((p) => Boolean(p.imageUrl) && (p.bubbles || []).length > 0);

      const sheet = await buildChapterContactSheetDataUrl(targetPanels);
      if (sheet) {
        const res = await fetch("/api/studio/audit-bubbles-batch", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal,
          body: JSON.stringify({
            contactSheetDataUrl: sheet.dataUrl,
            cols: sheet.cols,
            rows: sheet.rows,
            panels: targetPanels
              .filter((p) => sheet.includedPanelIds.includes(p.id))
              .map((p) => ({
                panelId: p.id,
                orderIndex: p.orderIndex,
                characters: p.characterIds.map((cid) => characterNamesById.get(cid) || cid),
                bubbles: (p.bubbles || [])
                  .filter((b) => !(respectUserMoved && b.userMoved) && b.kind !== "sfx")
                  .map((b) => ({
                    id: b.id,
                    kind: b.kind,
                    speaker: b.speaker,
                    text: b.text.slice(0, 80),
                  })),
              })),
          }),
        });
        if (res.ok) {
          const json = (await res.json()) as {
            placements?: Array<{
              panelId: string;
              bubbles?: Array<{
                id: string;
                xPercent: number;
                yPercent: number;
                widthPercent?: number;
                tail?: DialogueBubble["tail"];
                tailTargetX?: number;
                tailTargetY?: number;
              }>;
              warning?: string;
            }>;
          };
          for (const pl of json.placements || []) {
            const targetIdx = panelResults.findIndex((r) => r.panelId === pl.panelId);
            if (targetIdx < 0 || !Array.isArray(pl.bubbles)) continue;
            const entry = panelResults[targetIdx];
            let updatedInPanel = 0;
            const nextBubbles = entry.bubbles.map((b) => {
              if (respectUserMoved && b.userMoved) return b;
              const match = pl.bubbles!.find((u) => u.id === b.id);
              if (!match) return b;
              updatedInPanel += 1;
              return {
                ...b,
                xPercent: Math.round(clamp(match.xPercent, 3, 84)),
                yPercent: Math.round(clamp(match.yPercent, 3, 88)),
                widthPercent: match.widthPercent ? Math.round(clamp(match.widthPercent, 24, 78)) : b.widthPercent,
                tail: match.tail || b.tail,
                tailTargetX:
                  typeof match.tailTargetX === "number" ? Math.round(clamp(match.tailTargetX, 5, 95)) : b.tailTargetX,
                tailTargetY:
                  typeof match.tailTargetY === "number" ? Math.round(clamp(match.tailTargetY, 8, 94)) : b.tailTargetY,
                autoPlacedSource: "batch-ai" as const,
              };
            });
            panelResults[targetIdx] = {
              ...entry,
              mode: "batch-ai",
              bubbles: nextBubbles,
              adjustedBubblesCount: Math.max(entry.adjustedBubblesCount, updatedInPanel),
              warnings: pl.warning ? [...entry.warnings, pl.warning] : entry.warnings,
            };
          }
        } else {
          allWarnings.push("تعذّر الفحص الدُفعي بالـ LLM — تم الاعتماد على التوزيع المحلي المجاني.");
        }
      }
    } catch {
      allWarnings.push("تعذّر الاتصال بخدمة التجميع الدُفعي — تم الاحتفاظ بالتوزيع المحلي المجاني.");
    }
  }

  return {
    panelResults,
    totalPanelsChecked: panelResults.length,
    totalAdjustedBubbles,
    multiCharacterPanels,
    warnings: Array.from(new Set(allWarnings)).slice(0, 12),
  };
}
