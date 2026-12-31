import type { DialogueBubble } from "../types/studio";

export interface BalloonTailTarget {
  /** Target point X in balloon-local pixel coordinates */
  tx: number;
  /** Target point Y in balloon-local pixel coordinates */
  ty: number;
  /** Optional subtle bend (-1..1) for organic hand-drawn manhwa curve */
  curve?: number;
}

/**
 * Generates an authentic smooth Korean manhwa superellipse oval path (n ≈ 2.25)
 * with tangent-matched Bezier curve control points — zero boxy corners and zero
 * pinched seam artifacts at tail attachments.
 */
export function buildManhwaSuperellipsePath(
  w: number,
  h: number,
  inset = 2,
  n = 2.25,
): string {
  const cx = w / 2;
  const cy = h / 2;
  const rx = Math.max(8, w / 2 - inset);
  const ry = Math.max(8, h / 2 - inset);
  const steps = 48;
  const pts: Array<[number, number]> = [];
  for (let i = 0; i < steps; i++) {
    const theta = (i / steps) * Math.PI * 2;
    const ct = Math.cos(theta);
    const st = Math.sin(theta);
    const x = cx + Math.sign(ct) * Math.pow(Math.abs(ct), 2 / n) * rx;
    const y = cy + Math.sign(st) * Math.pow(Math.abs(st), 2 / n) * ry;
    pts.push([x, y]);
  }
  const mid = (a: [number, number], b: [number, number]): [number, number] => [
    (a[0] + b[0]) / 2,
    (a[1] + b[1]) / 2,
  ];
  const firstMid = mid(pts[steps - 1], pts[0]);
  const parts: string[] = [`M ${firstMid[0].toFixed(2)},${firstMid[1].toFixed(2)}`];
  for (let i = 0; i < steps; i++) {
    const curr = pts[i];
    const next = pts[(i + 1) % steps];
    const m = mid(curr, next);
    parts.push(
      `Q ${curr[0].toFixed(2)},${curr[1].toFixed(2)} ${m[0].toFixed(2)},${m[1].toFixed(2)}`,
    );
  }
  parts.push("Z");
  return parts.join(" ");
}

/**
 * Generates ONE continuous smooth Korean manhwa speech balloon with an integrated
 * organic tapered curved tail pointing cleanly toward (tx, ty) in local coordinates.
 * Works inside SVG with viewBox="0 0 w h" overflow="visible" — zero flickering,
 * zero harsh seams, crisp thin ink outlines.
 */
export function buildManhwaTailPath(
  w: number,
  h: number,
  inset: number,
  target: BalloonTailTarget,
): { tailFillPath: string; tailStrokePath: string } {
  const cx = w / 2;
  const cy = h / 2;
  const rx = Math.max(10, w / 2 - inset);
  const ry = Math.max(10, h / 2 - inset);

  const dx = target.tx - cx;
  const dy = target.ty - cy;
  const dist = Math.hypot(dx, dy) || 1;
  const dirAngle = Math.atan2(dy, dx);

  // Clamp base width organically so short balloons never bulge
  const baseHalfAngle = Math.min(0.24, Math.max(0.11, 14 / Math.max(rx, ry, 28)));
  const a1 = dirAngle - baseHalfAngle;
  const a2 = dirAngle + baseHalfAngle;

  // Slightly recessed inside the superellipse so fill overlaps seamlessly with zero hairline gap
  const n = 2.25;
  const superPt = (theta: number, shrink = 0.94): [number, number] => {
    const ct = Math.cos(theta);
    const st = Math.sin(theta);
    return [
      cx + Math.sign(ct) * Math.pow(Math.abs(ct), 2 / n) * rx * shrink,
      cy + Math.sign(st) * Math.pow(Math.abs(st), 2 / n) * ry * shrink,
    ];
  };

  const b1 = superPt(a1, 0.96);
  const b2 = superPt(a2, 0.96);
  const edgePt = superPt(dirAngle, 1.0);

  // Normal vector for gentle hand-drawn curve
  const nx = -dy / dist;
  const ny = dx / dist;
  const tailLen = Math.hypot(target.tx - edgePt[0], target.ty - edgePt[1]);
  const curveSign = target.curve ?? (dx >= 0 ? -0.18 : 0.18);
  const bendMag = Math.min(18, Math.max(3, tailLen * 0.22)) * curveSign;

  // Control points sweep gracefully toward the tapered tip
  const c1x = b1[0] + (target.tx - b1[0]) * 0.42 + nx * bendMag * 1.15;
  const c1y = b1[1] + (target.ty - b1[1]) * 0.42 + ny * bendMag * 1.15;

  const c2x = b2[0] + (target.tx - b2[0]) * 0.42 + nx * bendMag * 0.72;
  const c2y = b2[1] + (target.ty - b2[1]) * 0.42 + ny * bendMag * 0.72;

  // Stroke runs ONLY along the two exposed outer sides to keep the oval opening completely clean!
  const tailStrokePath = [
    `M ${b1[0].toFixed(2)},${b1[1].toFixed(2)}`,
    `Q ${c1x.toFixed(2)},${c1y.toFixed(2)} ${target.tx.toFixed(2)},${target.ty.toFixed(2)}`,
    `Q ${c2x.toFixed(2)},${c2y.toFixed(2)} ${b2[0].toFixed(2)},${b2[1].toFixed(2)}`,
  ].join(" ");

  // Closed fill connects inside the oval so the base merges seamlessly with white/ivory paper
  const innerAnchor = superPt(dirAngle, 0.78);
  const tailFillPath = `${tailStrokePath} L ${innerAnchor[0].toFixed(2)},${innerAnchor[1].toFixed(2)} Z`;

  return { tailFillPath, tailStrokePath };
}

/**
 * Generates clean diminishing thought trail circles pointing from the balloon edge toward (tx, ty).
 */
export function buildThoughtDots(
  w: number,
  h: number,
  target: BalloonTailTarget,
): Array<{ cx: number; cy: number; r: number }> {
  const cx = w / 2;
  const cy = h / 2;
  const rx = Math.max(10, w / 2 - 2);
  const ry = Math.max(10, h / 2 - 2);
  const angle = Math.atan2(target.ty - cy, target.tx - cx);
  const startX = cx + Math.cos(angle) * (rx * 0.98);
  const startY = cy + Math.sin(angle) * (ry * 0.98);

  const dots: Array<{ cx: number; cy: number; r: number }> = [];
  const specs: Array<[number, number]> = [
    [0.24, 5.2],
    [0.56, 3.8],
    [0.86, 2.5],
  ];
  for (const [t, r] of specs) {
    dots.push({
      cx: startX + (target.tx - startX) * t,
      cy: startY + (target.ty - startY) * t,
      r,
    });
  }
  return dots;
}

/**
 * Computes default tail tip in panel percentage coordinates based on bubble.tail & placementZone.
 */
export function resolveDefaultTailTargetPct(bubble: DialogueBubble): { tx: number; ty: number } {
  const x = bubble.xPercent;
  const y = bubble.yPercent;
  const w = bubble.widthPercent;
  const tail = bubble.tail || "none";
  const isBottomEdge = bubble.placementZone === "edge-bottom" || y >= 72;
  const isTopEdge = bubble.placementZone === "edge-top" || y <= 6;

  if (isBottomEdge && tail !== "top-left" && tail !== "top-right") {
    const ty = Math.max(18, Math.min(82, y - 16));
    if (tail === "left") return { tx: Math.max(8, x + w * 0.2), ty };
    if (tail === "right") return { tx: Math.min(92, x + w * 0.8), ty };
    return { tx: Math.max(8, Math.min(92, x + w * 0.5)), ty };
  }
  if (isTopEdge && tail !== "top-left" && tail !== "top-right") {
    const ty = Math.max(18, Math.min(82, y + 32));
    if (tail === "left") return { tx: Math.max(8, x + w * 0.22), ty };
    if (tail === "right") return { tx: Math.min(92, x + w * 0.78), ty };
    return { tx: Math.max(8, Math.min(92, x + w * 0.5)), ty };
  }

  if (tail === "left") return { tx: Math.max(4, x + w * 0.16), ty: Math.min(95, y + 22) };
  if (tail === "right") return { tx: Math.min(96, x + w * 0.84), ty: Math.min(95, y + 22) };
  if (tail === "top-left") return { tx: Math.max(4, x + w * 0.18), ty: Math.max(5, y - 10) };
  if (tail === "top-right") return { tx: Math.min(96, x + w * 0.82), ty: Math.max(5, y - 10) };
  return { tx: Math.max(5, Math.min(95, x + w * 0.5)), ty: Math.min(95, y + 24) };
}

export interface WebtoonBubblePlan {
  outerTopSfx: DialogueBubble[];
  outerTopNarration: DialogueBubble[];
  edgeAndInsideBubbles: DialogueBubble[];
  outerBottomNarration: DialogueBubble[];
  outerBottomSfx: DialogueBubble[];
  hasTopOverhang: boolean;
  hasBottomOverhang: boolean;
}

/**
 * Separates outer breathing-gutter SFX / narration cards from speech & thought balloons
 * that gracefully straddle the panel border (`edge-top` / `edge-bottom`) with curved SVG
 * tails reaching inside toward the speaker's face, while preserving `userMoved` positions 1:1.
 */
export function computeWebtoonBubblePlan(
  bubbles: DialogueBubble[],
  narrationAnchor?: "top-bridge" | "bottom-bridge" | "inside",
): WebtoonBubblePlan {
  const outerTopSfx: DialogueBubble[] = [];
  const outerBottomSfx: DialogueBubble[] = [];
  const outerTopNarration: DialogueBubble[] = [];
  const outerBottomNarration: DialogueBubble[] = [];
  const edgeAndInsideBubbles: DialogueBubble[] = [];

  const nonEmpty = (bubbles || []).filter((b) => Boolean((b.text || b.textEn || "").trim()));
  let topStraddleCount = 0;
  let bottomStraddleCount = 0;

  for (const b of nonEmpty) {
    if (b.kind === "sfx") {
      if (b.userMoved || b.placementZone === "inside") {
        edgeAndInsideBubbles.push(b);
      } else if (b.yPercent < 55) {
        outerTopSfx.push(b);
      } else {
        outerBottomSfx.push(b);
      }
      continue;
    }

    if (b.kind === "narration" && !b.userMoved && b.placementZone !== "inside") {
      if (
        b.placementZone === "edge-bottom" ||
        (b.placementZone !== "edge-top" &&
          (narrationAnchor === "bottom-bridge" ? b.yPercent >= 30 : b.yPercent >= 52))
      ) {
        outerBottomNarration.push(b);
      } else {
        outerTopNarration.push(b);
      }
      continue;
    }

    if (b.placementZone === "gutter" && !b.userMoved) {
      if (b.yPercent >= 52) outerBottomNarration.push(b);
      else outerTopNarration.push(b);
      continue;
    }

    // Speech or thought bubble
    if (b.userMoved || b.placementZone === "inside") {
      edgeAndInsideBubbles.push(b);
      continue;
    }

    const prefersBottom =
      b.placementZone === "edge-bottom" ||
      (b.placementZone !== "edge-top" && b.yPercent >= 54);
    const widthPct = Math.max(30, Math.min(62, b.widthPercent || 46));
    const clampedX = Math.max(5, Math.min(95 - widthPct, b.xPercent ?? 12));

    if (prefersBottom) {
      const slot = bottomStraddleCount++;
      const straddleY = slot === 0 ? 85 : Math.min(96, 93);
      const staggeredX =
        slot === 0
          ? clampedX
          : clampedX < 36
            ? Math.min(94 - widthPct, clampedX + 24)
            : Math.max(6, clampedX - 24);
      const resolvedTail = !b.tail || b.tail === "none" ? (staggeredX < 42 ? "left" : staggeredX > 52 ? "right" : "center") : b.tail;
      const defaultTarget = resolveDefaultTailTargetPct({
        ...b,
        xPercent: staggeredX,
        yPercent: straddleY,
        widthPercent: widthPct,
        tail: resolvedTail,
        placementZone: "edge-bottom",
      });
      edgeAndInsideBubbles.push({
        ...b,
        placementZone: "edge-bottom",
        xPercent: staggeredX,
        yPercent: straddleY,
        widthPercent: widthPct,
        tail: resolvedTail,
        tailTargetX: typeof b.tailTargetX === "number" ? b.tailTargetX : defaultTarget.tx,
        tailTargetY:
          typeof b.tailTargetY === "number" ? Math.min(82, Math.max(18, b.tailTargetY)) : defaultTarget.ty,
      });
    } else {
      const slot = topStraddleCount++;
      const straddleY = slot === 0 ? -9 : slot === 1 ? 3 : 14;
      const staggeredX =
        slot === 0
          ? clampedX
          : clampedX < 36
            ? Math.min(94 - widthPct, clampedX + 26)
            : Math.max(6, clampedX - 26);
      const resolvedTail = !b.tail || b.tail === "none" ? (staggeredX < 42 ? "left" : staggeredX > 52 ? "right" : "center") : b.tail;
      const defaultTarget = resolveDefaultTailTargetPct({
        ...b,
        xPercent: staggeredX,
        yPercent: straddleY,
        widthPercent: widthPct,
        tail: resolvedTail,
        placementZone: "edge-top",
      });
      edgeAndInsideBubbles.push({
        ...b,
        placementZone: "edge-top",
        xPercent: staggeredX,
        yPercent: straddleY,
        widthPercent: widthPct,
        tail: resolvedTail,
        tailTargetX: typeof b.tailTargetX === "number" ? b.tailTargetX : defaultTarget.tx,
        tailTargetY:
          typeof b.tailTargetY === "number" ? Math.min(82, Math.max(18, b.tailTargetY)) : defaultTarget.ty,
      });
    }
  }

  return {
    outerTopSfx,
    outerTopNarration,
    edgeAndInsideBubbles,
    outerBottomNarration,
    outerBottomSfx,
    hasTopOverhang: edgeAndInsideBubbles.some((b) => b.yPercent < 2),
    hasBottomOverhang: edgeAndInsideBubbles.some((b) => b.yPercent >= 78),
  };
}
