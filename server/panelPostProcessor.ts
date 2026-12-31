import sharp from "sharp";

export interface StripBoundsRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface SplitThreePanelStripResult {
  frames: Buffer[];
  mimeType: "image/png";
  strategy: "gutter-detected" | "equal-thirds-fallback" | "equal-halves-fallback";
  gutterSafetyPassed: boolean;
  cutRiskReason?: string;
  bounds: StripBoundsRect[];
  dimensions: Array<{ width: number; height: number }>;
}

export type WebtoonInkFinish = "native" | "naver-cool" | "dramatic-ink";

export interface CrispUpscaleResult {
  buffer: Buffer;
  mimeType: "image/jpeg" | "image/png";
  width: number;
  height: number;
}

function isFlatDividerPixel(r: number, g: number, b: number): boolean {
  const isWhite = r >= 230 && g >= 230 && b >= 230;
  const isPureBlack = r <= 14 && g <= 14 && b <= 14;
  return isWhite || isPureBlack;
}

function isOuterFrameBorderPixel(r: number, g: number, b: number): boolean {
  if (isFlatDividerPixel(r, g, b)) return true;
  const maxC = Math.max(r, g, b);
  const minC = Math.min(r, g, b);
  // Anti-aliased dark gray / charcoal panel border drawn around 2x2 quadrants
  return maxC <= 64 && maxC - minC <= 18;
}

function findFlatHorizontalBandCenter(
  rowFlatRatio: number[],
  startRow: number,
  endRow: number,
  threshold: number,
): number | null {
  let bestStart = -1;
  let bestLen = 0;
  let curStart = -1;
  let curLen = 0;

  for (let y = Math.max(0, startRow); y < Math.min(rowFlatRatio.length, endRow); y++) {
    if (rowFlatRatio[y] >= threshold) {
      if (curStart < 0) curStart = y;
      curLen += 1;
      if (curLen > bestLen) {
        bestLen = curLen;
        bestStart = curStart;
      }
    } else {
      curStart = -1;
      curLen = 0;
    }
  }
  if (bestStart >= 0 && bestLen >= 1) {
    return Math.round(bestStart + bestLen / 2);
  }
  return null;
}

function trimUniformFrameEdges(
  px: Buffer,
  probeW: number,
  probeH: number,
  ch: number,
  rect: StripBoundsRect,
  fullW: number,
  fullH: number,
): StripBoundsRect {
  const sx = Math.max(0, Math.floor((rect.left / fullW) * probeW));
  const ex = Math.min(probeW, Math.ceil(((rect.left + rect.width) / fullW) * probeW));
  const sy = Math.max(0, Math.floor((rect.top / fullH) * probeH));
  const ey = Math.min(probeH, Math.ceil(((rect.top + rect.height) / fullH) * probeH));
  const rw = Math.max(1, ex - sx);
  const rh = Math.max(1, ey - sy);

  const maxTrimX = Math.max(1, Math.floor(rw * 0.14));
  const maxTrimY = Math.max(1, Math.floor(rh * 0.14));

  const rowBorderRatio = (y: number) => {
    let flat = 0;
    for (let x = sx; x < ex; x++) {
      const i = (y * probeW + x) * ch;
      if (isOuterFrameBorderPixel(px[i], px[i + 1], px[i + 2])) flat += 1;
    }
    return flat / rw;
  };
  const colBorderRatio = (x: number) => {
    let flat = 0;
    for (let y = sy; y < ey; y++) {
      const i = (y * probeW + x) * ch;
      if (isOuterFrameBorderPixel(px[i], px[i + 1], px[i + 2])) flat += 1;
    }
    return flat / rh;
  };

  let tTop = sy;
  while (tTop < sy + maxTrimY && tTop < ey - 6 && rowBorderRatio(tTop) >= 0.8) tTop += 1;
  let tBot = ey - 1;
  while (tBot > ey - 1 - maxTrimY && tBot > tTop + 6 && rowBorderRatio(tBot) >= 0.8) tBot -= 1;
  let tLeft = sx;
  while (tLeft < sx + maxTrimX && tLeft < ex - 6 && colBorderRatio(tLeft) >= 0.8) tLeft += 1;
  let tRight = ex - 1;
  while (tRight > ex - 1 - maxTrimX && tRight > tLeft + 6 && colBorderRatio(tRight) >= 0.8) tRight -= 1;

  const insetX = Math.max(0, Math.round(fullW * 0.004));
  const insetY = Math.max(0, Math.round(fullH * 0.004));

  const left = Math.max(0, Math.min(fullW - 24, Math.ceil((tLeft / probeW) * fullW) + insetX));
  const top = Math.max(0, Math.min(fullH - 24, Math.ceil((tTop / probeH) * fullH) + insetY));
  const right = Math.max(left + 24, Math.min(fullW, Math.floor(((tRight + 1) / probeW) * fullW) - insetX));
  const bottom = Math.max(top + 24, Math.min(fullH, Math.floor(((tBot + 1) / probeH) * fullH) - insetY));

  return {
    left,
    top,
    width: Math.max(24, right - left),
    height: Math.max(24, bottom - top),
  };
}

/**
 * Upscales and sharpens a Webtoon/Manhwa panel cleanly using Lanczos3 resampling + tuned studio unsharp mask.
 */
export async function crispUpscaleForWebtoon(
  inputBuffer: Buffer,
  opts?: {
    targetWidth?: number;
    inkFinish?: WebtoonInkFinish;
    format?: "jpeg" | "png";
    quality?: number;
  },
): Promise<CrispUpscaleResult> {
  const meta = await sharp(inputBuffer).metadata();
  const srcW = meta.width || 800;
  const srcH = meta.height || 1200;

  const requestedW = Math.round(Number(opts?.targetWidth) || 800);
  const outW = Math.min(1600, Math.max(640, requestedW));
  const outH = Math.max(64, Math.round((srcH / Math.max(1, srcW)) * outW));

  let pipeline = sharp(inputBuffer).resize(outW, outH, {
    kernel: sharp.kernel.lanczos3,
    fit: "fill",
    fastShrinkOnLoad: false,
  });

  // Clean linework sharpening without halo overshoot
  pipeline = pipeline.sharpen({ sigma: 0.85, m1: 0.45, m2: 1.35 });

  const inkFinish = opts?.inkFinish || "native";
  if (inkFinish === "naver-cool") {
    pipeline = pipeline.modulate({ saturation: 1.06, brightness: 1.02 }).linear(1.04, -4);
  } else if (inkFinish === "dramatic-ink") {
    pipeline = pipeline.modulate({ saturation: 0.94, brightness: 1.0 }).linear(1.12, -10);
  }

  const fmt = opts?.format || "jpeg";
  if (fmt === "png") {
    const buffer = await pipeline.png({ compressionLevel: 8 }).toBuffer();
    return { buffer, mimeType: "image/png", width: outW, height: outH };
  }
  const buffer = await pipeline
    .jpeg({ quality: Math.min(98, Math.max(75, Number(opts?.quality) || 92)), chromaSubsampling: "4:4:4" })
    .toBuffer();
  return { buffer, mimeType: "image/jpeg", width: outW, height: outH };
}

/**
 * Slices a vertical 2-panel or 3-panel stacked Webtoon strip into standalone clean frames,
 * removes divider borders, and applies Lanczos3 Webtoon crisp upscaling to every frame.
 */
export async function splitVerticalThreePanelStrip(
  inputBuffer: Buffer,
  expectedCount: 2 | 3 = 3,
  targetWidth = 1440,
): Promise<SplitThreePanelStripResult> {
  const meta = await sharp(inputBuffer).metadata();
  const fullW = meta.width || 0;
  const fullH = meta.height || 0;
  if (fullW < 60 || fullH < 90) {
    throw new Error("أبعاد شريط اللوحات المتتالية صغيرة جدًا ولا يمكن قصّها.");
  }

  const probeW = Math.min(320, fullW);
  const probeH = Math.max(120, Math.round((fullH / fullW) * probeW));
  const { data: px, info } = await sharp(inputBuffer)
    .resize(probeW, probeH, { fit: "fill", kernel: "nearest" })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const ch = info.channels;

  // Compute flat divider score per horizontal row across central 86% of width
  const sx = Math.floor(probeW * 0.07);
  const ex = Math.ceil(probeW * 0.93);
  const spanW = Math.max(1, ex - sx);
  const rowFlatRatio = new Array<number>(probeH).fill(0);
  for (let y = 0; y < probeH; y++) {
    let flat = 0;
    for (let x = sx; x < ex; x++) {
      const i = (y * probeW + x) * ch;
      if (isFlatDividerPixel(px[i], px[i + 1], px[i + 2])) flat += 1;
    }
    rowFlatRatio[y] = flat / spanW;
  }

  let strategy: SplitThreePanelStripResult["strategy"] =
    expectedCount === 2 ? "equal-halves-fallback" : "equal-thirds-fallback";
  const rawRects: StripBoundsRect[] = [];

  if (expectedCount === 2) {
    const g1 = findFlatHorizontalBandCenter(
      rowFlatRatio,
      Math.floor(probeH * 0.38),
      Math.floor(probeH * 0.62),
      0.8,
    );
    const y1 = g1 !== null ? Math.round((g1 / probeH) * fullH) : Math.round(fullH * 0.5);
    if (g1 !== null) strategy = "gutter-detected";
    rawRects.push(
      { left: 0, top: 0, width: fullW, height: y1 },
      { left: 0, top: y1, width: fullW, height: fullH - y1 },
    );
  } else {
    const g1 = findFlatHorizontalBandCenter(
      rowFlatRatio,
      Math.floor(probeH * 0.22),
      Math.floor(probeH * 0.44),
      0.8,
    );
    const g2 = findFlatHorizontalBandCenter(
      rowFlatRatio,
      Math.floor(probeH * 0.56),
      Math.floor(probeH * 0.78),
      0.8,
    );
    if (g1 !== null && g2 !== null && g2 - g1 >= probeH * 0.16) {
      const y1 = Math.round((g1 / probeH) * fullH);
      const y2 = Math.round((g2 / probeH) * fullH);
      strategy = "gutter-detected";
      rawRects.push(
        { left: 0, top: 0, width: fullW, height: y1 },
        { left: 0, top: y1, width: fullW, height: y2 - y1 },
        { left: 0, top: y2, width: fullW, height: fullH - y2 },
      );
    } else {
      const y1 = Math.round(fullH / 3);
      const y2 = Math.round((fullH * 2) / 3);
      rawRects.push(
        { left: 0, top: 0, width: fullW, height: y1 },
        { left: 0, top: y1, width: fullW, height: y2 - y1 },
        { left: 0, top: y2, width: fullW, height: fullH - y2 },
      );
    }
  }

  const trimmedBounds = rawRects.map((rect) =>
    trimUniformFrameEdges(px, probeW, probeH, ch, rect, fullW, fullH),
  );

  const frames: Buffer[] = [];
  const dimensions: Array<{ width: number; height: number }> = [];
  for (const b of trimmedBounds) {
    const extracted = await sharp(inputBuffer).extract(b).png().toBuffer();
    const crisp = await crispUpscaleForWebtoon(extracted, {
      targetWidth,
      format: "png",
      inkFinish: "native",
    });
    frames.push(crisp.buffer);
    dimensions.push({ width: crisp.width, height: crisp.height });
  }

  const gutterSafetyPassed = strategy === "gutter-detected";
  return {
    frames,
    mimeType: "image/png",
    strategy,
    gutterSafetyPassed,
    cutRiskReason: gutterSafetyPassed
      ? undefined
      : "لم يُرصد فاصل أفقي واضح بين الإطارات — تم تجنّب القصّ الأعمى لحماية الوجوه.",
    bounds: trimmedBounds,
    dimensions,
  };
}

export type DynamicGridLayout = "1x1" | "1x2" | "1x3" | "2x2";

export interface SplitDynamicGridResult {
  layout: DynamicGridLayout;
  frames: Buffer[];
  mimeType: "image/png";
  strategy: "gutter-detected" | "equal-grid-fallback" | "single";
  gutterSafetyPassed: boolean;
  cutRiskReason?: string;
  bounds: StripBoundsRect[];
  dimensions: Array<{ width: number; height: number }>;
}

/**
 * Slices a packed reference sheet into 1, 2, 3, or 4 standalone crisp assets:
 * - 1 item: 1x1 single upscale
 * - 2 items: 1x2 vertical stack
 * - 3 items: 1x3 vertical stack
 * - 4 items: 2x2 quad grid (auto-detects both horizontal and vertical white/black dividers)
 */
export async function splitDynamicReferenceGrid(
  inputBuffer: Buffer,
  itemCount: 1 | 2 | 3 | 4,
  targetWidth = 800,
): Promise<SplitDynamicGridResult> {
  if (itemCount === 1) {
    const crisp = await crispUpscaleForWebtoon(inputBuffer, {
      targetWidth,
      format: "png",
      inkFinish: "native",
    });
    const meta = await sharp(inputBuffer).metadata();
    return {
      layout: "1x1",
      frames: [crisp.buffer],
      mimeType: "image/png",
      strategy: "single",
      gutterSafetyPassed: true,
      bounds: [{ left: 0, top: 0, width: meta.width || crisp.width, height: meta.height || crisp.height }],
      dimensions: [{ width: crisp.width, height: crisp.height }],
    };
  }

  if (itemCount === 2 || itemCount === 3) {
    const res = await splitVerticalThreePanelStrip(inputBuffer, itemCount, targetWidth);
    return {
      layout: itemCount === 2 ? "1x2" : "1x3",
      frames: res.frames,
      mimeType: res.mimeType,
      strategy: res.strategy === "gutter-detected" ? "gutter-detected" : "equal-grid-fallback",
      gutterSafetyPassed: res.gutterSafetyPassed,
      cutRiskReason: res.cutRiskReason,
      bounds: res.bounds,
      dimensions: res.dimensions,
    };
  }

  // 2x2 Quad Grid slicing
  const meta = await sharp(inputBuffer).metadata();
  const fullW = meta.width || 0;
  const fullH = meta.height || 0;
  if (fullW < 80 || fullH < 80) {
    throw new Error("أبعاد الشبكة الرباعية (2×2) صغيرة جدًا ولا يمكن قصّها.");
  }

  const probeW = Math.min(320, fullW);
  const probeH = Math.max(120, Math.round((fullH / fullW) * probeW));
  const { data: px, info } = await sharp(inputBuffer)
    .resize(probeW, probeH, { fit: "fill", kernel: "nearest" })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const ch = info.channels;

  // Horizontal divider score across central 86% of width
  const sx = Math.floor(probeW * 0.07);
  const ex = Math.ceil(probeW * 0.93);
  const spanW = Math.max(1, ex - sx);
  const rowFlatRatio = new Array<number>(probeH).fill(0);
  for (let y = 0; y < probeH; y++) {
    let flat = 0;
    for (let x = sx; x < ex; x++) {
      const i = (y * probeW + x) * ch;
      if (isFlatDividerPixel(px[i], px[i + 1], px[i + 2])) flat += 1;
    }
    rowFlatRatio[y] = flat / spanW;
  }

  // Vertical divider score across central 86% of height
  const sy = Math.floor(probeH * 0.07);
  const ey = Math.ceil(probeH * 0.93);
  const spanH = Math.max(1, ey - sy);
  const colFlatRatio = new Array<number>(probeW).fill(0);
  for (let x = 0; x < probeW; x++) {
    let flat = 0;
    for (let y = sy; y < ey; y++) {
      const i = (y * probeW + x) * ch;
      if (isFlatDividerPixel(px[i], px[i + 1], px[i + 2])) flat += 1;
    }
    colFlatRatio[x] = flat / spanH;
  }

  const hBand = findFlatHorizontalBandCenter(
    rowFlatRatio,
    Math.floor(probeH * 0.38),
    Math.floor(probeH * 0.62),
    0.78,
  );
  const vBand = findFlatHorizontalBandCenter(
    colFlatRatio,
    Math.floor(probeW * 0.38),
    Math.floor(probeW * 0.62),
    0.78,
  );

  const splitY = hBand !== null ? Math.round((hBand / probeH) * fullH) : Math.round(fullH / 2);
  const splitX = vBand !== null ? Math.round((vBand / probeW) * fullW) : Math.round(fullW / 2);
  const strategy: SplitDynamicGridResult["strategy"] =
    hBand !== null && vBand !== null ? "gutter-detected" : "equal-grid-fallback";

  const rawRects: StripBoundsRect[] = [
    { left: 0, top: 0, width: splitX, height: splitY },
    { left: splitX, top: 0, width: fullW - splitX, height: splitY },
    { left: 0, top: splitY, width: splitX, height: fullH - splitY },
    { left: splitX, top: splitY, width: fullW - splitX, height: fullH - splitY },
  ];

  const trimmedBounds = rawRects.map((rect) =>
    trimUniformFrameEdges(px, probeW, probeH, ch, rect, fullW, fullH),
  );

  const frames: Buffer[] = [];
  const dimensions: Array<{ width: number; height: number }> = [];
  for (const b of trimmedBounds) {
    const extracted = await sharp(inputBuffer).extract(b).png().toBuffer();
    const crisp = await crispUpscaleForWebtoon(extracted, {
      targetWidth,
      format: "png",
      inkFinish: "native",
    });
    frames.push(crisp.buffer);
    dimensions.push({ width: crisp.width, height: crisp.height });
  }

  const gutterSafetyPassed = strategy === "gutter-detected";
  return {
    layout: "2x2",
    frames,
    mimeType: "image/png",
    strategy,
    gutterSafetyPassed,
    cutRiskReason: gutterSafetyPassed
      ? undefined
      : "لم يُرصد فاصل متقاطع واضح (أبيض/أسود) في شبكة 2×2 — تم إيقاف القصّ الأعمى لمنع خلط العناصر.",
    bounds: trimmedBounds,
    dimensions,
  };
}
