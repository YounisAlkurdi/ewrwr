import { getStroke } from "perfect-freehand";
import { useEffect, useRef, useState } from "react";
import rough from "roughjs";
import type { FreehandInkStroke, MangaEffectKind } from "../types/studio";

export type MangaEffectBlend = "auto" | "normal" | "soft" | "multiply" | "screen";

interface MangaEffectsLayerProps {
  effect?: MangaEffectKind;
  intensity?: number; // 0.2 - 1.0
  blendMode?: MangaEffectBlend;
  inkStrokes?: FreehandInkStroke[];
  seed?: number;
}

function getSvgPathFromStroke(stroke: number[][]): string {
  if (!stroke.length) return "";
  const d = stroke.reduce<Array<string | number>>(
    (acc, [x0, y0], i, arr) => {
      const [x1, y1] = arr[(i + 1) % arr.length];
      acc.push(x0, y0, (x0 + x1) / 2, (y0 + y1) / 2);
      return acc;
    },
    ["M", ...stroke[0], "Q"],
  );
  d.push("Z");
  return d.join(" ");
}

function seededRand(seed: number): () => number {
  let s = (Math.floor(seed) || 1) >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function resolveDefaultBlend(effect: MangaEffectKind): React.CSSProperties["mixBlendMode"] {
  switch (effect) {
    case "screentone":
      return "multiply";
    case "rain":
    case "sparks":
    case "glow":
      return "screen";
    case "smoke":
    case "dust":
      return "normal";
    default:
      return "normal";
  }
}

/**
 * Renders aspect-ratio-aware, hand-inked manga/manhwa visual FX using `roughjs` (MIT)
 * and `perfect-freehand` (MIT). Uses ResizeObserver so radial bursts, frames, and
 * particles never distort on wide, square, or tall webtoon panels.
 */
export function MangaEffectsLayer({
  effect = "none",
  intensity = 0.72,
  blendMode = "auto",
  inkStrokes = [],
  seed = 42,
}: MangaEffectsLayerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [size, setSize] = useState<{ w: number; h: number }>({ w: 400, h: 560 });

  const clampedIntensity = Math.max(0.2, Math.min(1, Number.isFinite(intensity) ? intensity : 0.72));
  const resolvedBlend: React.CSSProperties["mixBlendMode"] =
    blendMode === "auto"
      ? resolveDefaultBlend(effect)
      : blendMode === "soft"
        ? "soft-light"
        : blendMode;

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((entries) => {
      const r = entries[0]?.contentRect;
      if (!r || r.width < 16 || r.height < 16) return;
      const w = Math.round(r.width);
      const h = Math.round(r.height);
      setSize((prev) => (Math.abs(prev.w - w) > 6 || Math.abs(prev.h - h) > 6 ? { w, h } : prev));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    if (!effect || effect === "none") return;

    const rc = rough.svg(svg);
    const W = size.w;
    const H = size.h;
    const minDim = Math.min(W, H);
    const maxDiag = Math.hypot(W, H);
    const rand = seededRand(seed * 31 + 17);
    const ns = "http://www.w3.org/2000/svg";

    const addEl = (tag: string, attrs: Record<string, string | number>) => {
      const el = document.createElementNS(ns, tag);
      for (const [k, v] of Object.entries(attrs)) {
        el.setAttribute(k, String(v));
      }
      svg.appendChild(el);
      return el;
    };

    if (effect === "speed-radial") {
      const cx = W * 0.5;
      const cy = H * 0.48;
      const count = Math.round(36 + clampedIntensity * 48);
      // Tapered ink triangles converging outside a clean central oval so faces stay clear
      for (let i = 0; i < count; i++) {
        const angle = (i / count) * Math.PI * 2 + (rand() - 0.5) * 0.08;
        const innerRx = W * (0.24 + rand() * 0.14);
        const innerRy = H * (0.22 + rand() * 0.14);
        const outerR = maxDiag * 0.72;
        const spread = (0.008 + rand() * 0.022) * (0.65 + clampedIntensity * 0.65);

        const ix = cx + Math.cos(angle) * innerRx;
        const iy = cy + Math.sin(angle) * innerRy;
        const ox1 = cx + Math.cos(angle - spread) * outerR;
        const oy1 = cy + Math.sin(angle - spread) * outerR;
        const ox2 = cx + Math.cos(angle + spread) * outerR;
        const oy2 = cy + Math.sin(angle + spread) * outerR;

        const isHighlight = i % 5 === 0;
        addEl("polygon", {
          points: `${ix.toFixed(1)},${iy.toFixed(1)} ${ox1.toFixed(1)},${oy1.toFixed(1)} ${ox2.toFixed(1)},${oy2.toFixed(1)}`,
          fill: isHighlight
            ? `rgba(248,250,252,${(0.28 + clampedIntensity * 0.34).toFixed(2)})`
            : `rgba(9,13,22,${(0.32 + clampedIntensity * 0.42).toFixed(2)})`,
        });

        if (i % 4 === 0) {
          svg.appendChild(
            rc.line(ix, iy, (ox1 + ox2) / 2, (oy1 + oy2) / 2, {
              stroke: isHighlight ? "rgba(255,255,255,0.52)" : "rgba(15,23,42,0.7)",
              strokeWidth: 0.9 + clampedIntensity * 0.9,
              roughness: 1.35,
              seed: seed + i * 7,
            }),
          );
        }
      }
    } else if (effect === "speed-vertical") {
      const count = Math.round(24 + clampedIntensity * 38);
      for (let i = 0; i < count; i++) {
        const edgeSide = i % 2 === 0;
        const bandWidth = W * (0.28 + rand() * 0.16);
        const x = edgeSide ? rand() * bandWidth : W - rand() * bandWidth;
        const thickness = (1.1 + rand() * 4.2) * (0.65 + clampedIntensity * 0.6);
        const topY = -10 + rand() * H * 0.16;
        const botY = H * (0.72 + rand() * 0.32);
        const isLight = i % 3 === 0;

        addEl("polygon", {
          points: `${x.toFixed(1)},${topY.toFixed(1)} ${(x + thickness).toFixed(1)},${topY.toFixed(1)} ${(x + thickness * 0.3).toFixed(1)},${botY.toFixed(1)}`,
          fill: isLight
            ? `rgba(248,250,252,${(0.18 + clampedIntensity * 0.32).toFixed(2)})`
            : `rgba(8,12,20,${(0.24 + clampedIntensity * 0.42).toFixed(2)})`,
        });

        if (i % 3 === 1) {
          svg.appendChild(
            rc.line(x, topY, x + (rand() - 0.5) * 4, botY, {
              stroke: isLight ? "rgba(255,255,255,0.38)" : "rgba(9,13,22,0.58)",
              strokeWidth: 1.0,
              roughness: 0.9,
              seed: seed + i * 5,
            }),
          );
        }
      }
    } else if (effect === "dark-frame") {
      const pad = Math.max(8, minDim * 0.025);
      // Hand-inked outer vignette border
      svg.appendChild(
        rc.rectangle(pad, pad, W - pad * 2, H - pad * 2, {
          stroke: `rgba(8,10,16,${(0.65 + clampedIntensity * 0.32).toFixed(2)})`,
          strokeWidth: 4 + clampedIntensity * 7,
          roughness: 2.1,
          bowing: 1.4,
          seed,
        }),
      );
      svg.appendChild(
        rc.rectangle(pad + 6, pad + 6, W - (pad + 6) * 2, H - (pad + 6) * 2, {
          stroke: `rgba(248,250,252,${(0.16 + clampedIntensity * 0.22).toFixed(2)})`,
          strokeWidth: 1.2,
          roughness: 1.3,
          seed: seed + 13,
        }),
      );
      // Corner dramatic ink hatch lines
      const hatchCount = Math.round(7 + clampedIntensity * 10);
      const corners = [
        [0, 0, 1, 1],
        [W, 0, -1, 1],
        [0, H, 1, -1],
        [W, H, -1, -1],
      ];
      for (const [cx, cy, dx, dy] of corners) {
        for (let i = 1; i <= hatchCount; i++) {
          const d = i * (minDim * 0.024);
          svg.appendChild(
            rc.line(cx + dx * d, cy, cx, cy + dy * d, {
              stroke: `rgba(8,10,16,${(0.28 + clampedIntensity * 0.38).toFixed(2)})`,
              strokeWidth: 1.4,
              roughness: 1.6,
              seed: seed + i * 19 + cx,
            }),
          );
        }
      }
    } else if (effect === "impact-burst") {
      const cx = W * 0.5;
      const cy = H * 0.5;
      const spikes = Math.round(18 + clampedIntensity * 16);
      const outerPts: [number, number][] = [];
      const innerPts: [number, number][] = [];
      for (let i = 0; i < spikes * 2; i++) {
        const angle = (i / (spikes * 2)) * Math.PI * 2;
        const isPeak = i % 2 === 0;
        const rScale = isPeak ? 0.56 + rand() * 0.14 : 0.34 + rand() * 0.1;
        outerPts.push([cx + Math.cos(angle) * W * rScale * 1.15, cy + Math.sin(angle) * H * rScale * 1.15]);
        innerPts.push([
          cx + Math.cos(angle) * W * (rScale * 0.88),
          cy + Math.sin(angle) * H * (rScale * 0.88),
        ]);
      }
      // Subtle shock rays behind burst
      for (let i = 0; i < spikes; i += 2) {
        const angle = (i / spikes) * Math.PI * 2;
        const x1 = cx + Math.cos(angle) * minDim * 0.38;
        const y1 = cy + Math.sin(angle) * minDim * 0.38;
        const x2 = cx + Math.cos(angle) * maxDiag * 0.68;
        const y2 = cy + Math.sin(angle) * maxDiag * 0.68;
        svg.appendChild(
          rc.line(x1, y1, x2, y2, {
            stroke: `rgba(254,243,199,${(0.32 + clampedIntensity * 0.35).toFixed(2)})`,
            strokeWidth: 1.5 + clampedIntensity * 1.6,
            roughness: 1.8,
            seed: seed + i * 3,
          }),
        );
      }
      svg.appendChild(
        rc.polygon(outerPts, {
          stroke: "#fef3c7",
          strokeWidth: 2.5 + clampedIntensity * 2.2,
          roughness: 1.9,
          seed: seed + 7,
        }),
      );
      svg.appendChild(
        rc.polygon(innerPts, {
          stroke: "#090d16",
          strokeWidth: 1.8 + clampedIntensity * 1.2,
          roughness: 1.3,
          seed: seed + 11,
        }),
      );
    } else if (effect === "rain") {
      // Multi-depth atmospheric angled rain streaks + faint splash ripples
      const backCount = Math.round(32 + clampedIntensity * 54);
      const foreCount = Math.round(14 + clampedIntensity * 28);
      for (let i = 0; i < backCount; i++) {
        const x = rand() * (W + 80) - 40;
        const y = rand() * H;
        const len = 18 + rand() * 36;
        const tilt = len * 0.28;
        addEl("line", {
          x1: x.toFixed(1),
          y1: y.toFixed(1),
          x2: (x - tilt).toFixed(1),
          y2: (y + len).toFixed(1),
          stroke: "rgba(226,232,240,0.42)",
          "stroke-width": (0.65 + rand() * 0.55).toFixed(2),
          "stroke-opacity": (0.28 + clampedIntensity * 0.42).toFixed(2),
          "stroke-linecap": "round",
        });
      }
      for (let i = 0; i < foreCount; i++) {
        const x = rand() * (W + 90) - 30;
        const y = rand() * H;
        const len = 46 + rand() * 68;
        const tilt = len * 0.28;
        svg.appendChild(
          rc.line(x, y, x - tilt, y + len, {
            stroke: `rgba(241,245,249,${(0.32 + clampedIntensity * 0.46).toFixed(2)})`,
            strokeWidth: 1.2 + rand() * 1.1,
            roughness: 0.75,
            seed: seed + i * 11,
          }),
        );
      }
      // Subtle lower-frame impact splashes
      const splashes = Math.round(6 + clampedIntensity * 10);
      for (let i = 0; i < splashes; i++) {
        const sx = rand() * W;
        const sy = H * (0.76 + rand() * 0.22);
        const sr = 5 + rand() * 10;
        svg.appendChild(
          rc.ellipse(sx, sy, sr * 2.2, sr * 0.55, {
            stroke: `rgba(226,232,240,${(0.2 + clampedIntensity * 0.32).toFixed(2)})`,
            strokeWidth: 0.9,
            roughness: 1.2,
            seed: seed + i * 29,
          }),
        );
      }
    } else if (effect === "smoke") {
      // Soft layered organic mist & fog puffs + delicate Rough.js contour wisps
      const defs = addEl("defs", {});
      const grad = document.createElementNS(ns, "radialGradient");
      grad.setAttribute("id", `sifr-fog-${seed}`);
      const stops = [
        ["0%", `rgba(226,232,240,${(0.22 + clampedIntensity * 0.34).toFixed(2)})`],
        ["55%", `rgba(148,163,184,${(0.11 + clampedIntensity * 0.2).toFixed(2)})`],
        ["100%", "rgba(15,23,42,0)"],
      ];
      for (const [off, col] of stops) {
        const st = document.createElementNS(ns, "stop");
        st.setAttribute("offset", off);
        st.setAttribute("stop-color", col);
        grad.appendChild(st);
      }
      defs.appendChild(grad);

      const puffs = Math.round(7 + clampedIntensity * 9);
      for (let i = 0; i < puffs; i++) {
        const px = rand() * W;
        const py = H * (0.58 + rand() * 0.44);
        const rx = W * (0.24 + rand() * 0.26);
        const ry = H * (0.12 + rand() * 0.16);
        addEl("ellipse", {
          cx: px.toFixed(1),
          cy: py.toFixed(1),
          rx: rx.toFixed(1),
          ry: ry.toFixed(1),
          fill: `url(#sifr-fog-${seed})`,
        });
      }
      // Subtle top atmospheric haze
      const topGrad = document.createElementNS(ns, "linearGradient");
      topGrad.setAttribute("id", `sifr-haze-${seed}`);
      topGrad.setAttribute("x1", "0");
      topGrad.setAttribute("y1", "1");
      topGrad.setAttribute("x2", "0");
      topGrad.setAttribute("y2", "0");
      const s1 = document.createElementNS(ns, "stop");
      s1.setAttribute("offset", "0%");
      s1.setAttribute("stop-color", `rgba(203,213,225,${(0.18 + clampedIntensity * 0.24).toFixed(2)})`);
      const s2 = document.createElementNS(ns, "stop");
      s2.setAttribute("offset", "48%");
      s2.setAttribute("stop-color", "rgba(203,213,225,0)");
      topGrad.appendChild(s1);
      topGrad.appendChild(s2);
      defs.appendChild(topGrad);
      addEl("rect", { x: 0, y: 0, width: W, height: H, fill: `url(#sifr-haze-${seed})` });

      // Hand-inked drifting smoke curls
      const curls = Math.round(3 + clampedIntensity * 4);
      for (let i = 0; i < curls; i++) {
        const sx = W * (0.08 + rand() * 0.65);
        const sy = H * (0.68 + rand() * 0.24);
        const d = `M ${sx} ${sy} C ${sx + 40} ${sy - 28}, ${sx + 80} ${sy + 18}, ${sx + 130} ${sy - 14}`;
        svg.appendChild(
          rc.path(d, {
            stroke: `rgba(241,245,249,${(0.14 + clampedIntensity * 0.24).toFixed(2)})`,
            strokeWidth: 1.5,
            roughness: 1.9,
            seed: seed + i * 23,
          }),
        );
      }
    } else if (effect === "dust") {
      const defs = addEl("defs", {});
      const g = document.createElementNS(ns, "radialGradient");
      g.setAttribute("id", `sifr-mote-${seed}`);
      const st1 = document.createElementNS(ns, "stop");
      st1.setAttribute("offset", "0%");
      st1.setAttribute("stop-color", "#fef9c3");
      st1.setAttribute("stop-opacity", "0.95");
      const st2 = document.createElementNS(ns, "stop");
      st2.setAttribute("offset", "100%");
      st2.setAttribute("stop-color", "#f8fafc");
      st2.setAttribute("stop-opacity", "0");
      g.appendChild(st1);
      g.appendChild(st2);
      defs.appendChild(g);

      const count = Math.round(22 + clampedIntensity * 38);
      for (let i = 0; i < count; i++) {
        const cx = rand() * W;
        const cy = rand() * H;
        const r = 1.4 + rand() * (i % 5 === 0 ? 7.5 : 3.2);
        addEl("circle", {
          cx: cx.toFixed(1),
          cy: cy.toFixed(1),
          r: r.toFixed(1),
          fill: `url(#sifr-mote-${seed})`,
          opacity: (0.2 + rand() * 0.55 * clampedIntensity).toFixed(2),
        });
      }
    } else if (effect === "sparks") {
      const defs = addEl("defs", {});
      const g = document.createElementNS(ns, "radialGradient");
      g.setAttribute("id", `sifr-ember-${seed}`);
      const st1 = document.createElementNS(ns, "stop");
      st1.setAttribute("offset", "0%");
      st1.setAttribute("stop-color", "rgba(251,146,60,0.42)");
      const st2 = document.createElementNS(ns, "stop");
      st2.setAttribute("offset", "100%");
      st2.setAttribute("stop-color", "rgba(239,68,68,0)");
      g.appendChild(st1);
      g.appendChild(st2);
      defs.appendChild(g);

      addEl("ellipse", {
        cx: (W * 0.5).toFixed(1),
        cy: (H * 0.88).toFixed(1),
        rx: (W * 0.6).toFixed(1),
        ry: (H * 0.22).toFixed(1),
        fill: `url(#sifr-ember-${seed})`,
        opacity: clampedIntensity.toFixed(2),
      });

      const count = Math.round(18 + clampedIntensity * 34);
      for (let i = 0; i < count; i++) {
        const x = rand() * W;
        const y = rand() * H;
        const dx = (rand() - 0.5) * 18;
        const dy = -(10 + rand() * 34);
        const mx = x + dx * 0.4 + (rand() - 0.5) * 10;
        const my = y + dy * 0.55;
        const isBright = i % 3 === 0;
        svg.appendChild(
          rc.path(`M ${x.toFixed(1)} ${y.toFixed(1)} Q ${mx.toFixed(1)} ${my.toFixed(1)} ${(x + dx).toFixed(1)} ${(y + dy).toFixed(1)}`, {
            stroke: isBright ? "#fef08a" : "#fb923c",
            strokeWidth: (isBright ? 2.4 : 1.5) * (0.7 + clampedIntensity * 0.5),
            roughness: 1.15,
            seed: seed + i * 17,
          }),
        );
        if (i % 4 === 0) {
          addEl("circle", {
            cx: (x + dx).toFixed(1),
            cy: (y + dy).toFixed(1),
            r: (1.5 + rand() * 2.4).toFixed(1),
            fill: "#fef9c3",
            opacity: (0.45 + clampedIntensity * 0.45).toFixed(2),
          });
        }
      }
    } else if (effect === "glow") {
      const defs = addEl("defs", {});
      const g = document.createElementNS(ns, "radialGradient");
      g.setAttribute("id", `sifr-bloom-${seed}`);
      const stops: [string, string][] = [
        ["0%", `rgba(254,249,195,${(0.3 + clampedIntensity * 0.4).toFixed(2)})`],
        ["34%", `rgba(125,211,252,${(0.14 + clampedIntensity * 0.22).toFixed(2)})`],
        ["100%", "rgba(56,189,248,0)"],
      ];
      for (const [off, col] of stops) {
        const st = document.createElementNS(ns, "stop");
        st.setAttribute("offset", off);
        st.setAttribute("stop-color", col);
        g.appendChild(st);
      }
      defs.appendChild(g);
      const gx = W * 0.5;
      const gy = H * 0.36;
      addEl("circle", {
        cx: gx.toFixed(1),
        cy: gy.toFixed(1),
        r: (minDim * 0.78).toFixed(1),
        fill: `url(#sifr-bloom-${seed})`,
      });
      // Delicate diagonal god-rays
      for (let i = 0; i < 4; i++) {
        const rx = gx + (i - 1.5) * W * 0.14;
        addEl("polygon", {
          points: `${(rx - 14).toFixed(1)},0 ${(rx + 14).toFixed(1)},0 ${(rx + 95).toFixed(1)},${H} ${(rx + 25).toFixed(1)},${H}`,
          fill: `rgba(254,243,199,${(0.05 + clampedIntensity * 0.08).toFixed(2)})`,
        });
      }
    }
  }, [effect, seed, size.w, size.h, clampedIntensity]);

  const hasContent = (effect && effect !== "none") || inkStrokes.length > 0;
  if (!hasContent) return null;

  return (
    <div ref={containerRef} className="absolute inset-0 pointer-events-none overflow-hidden z-[1]">
      {effect === "screentone" && (
        <div
          className="absolute inset-0"
          style={{
            opacity: Math.min(0.85, 0.18 + clampedIntensity * 0.52),
            mixBlendMode: resolvedBlend === "normal" ? "multiply" : resolvedBlend,
            backgroundImage:
              "radial-gradient(circle, rgba(15,23,42,0.92) 1.35px, transparent 1.5px), radial-gradient(circle, rgba(30,41,59,0.55) 0.9px, transparent 1.1px)",
            backgroundSize: "7px 7px, 7px 7px",
            backgroundPosition: "0 0, 3.5px 3.5px",
            maskImage:
              "radial-gradient(ellipse at center, transparent 32%, rgba(0,0,0,0.8) 78%, black 100%)",
            WebkitMaskImage:
              "radial-gradient(ellipse at center, transparent 32%, rgba(0,0,0,0.8) 78%, black 100%)",
          }}
        />
      )}

      <svg
        ref={svgRef}
        viewBox={`0 0 ${size.w} ${size.h}`}
        className="absolute inset-0 w-full h-full"
        style={{
          mixBlendMode: effect === "screentone" ? "normal" : resolvedBlend,
          opacity: effect === "screentone" ? 0 : Math.min(1, 0.3 + clampedIntensity * 0.7),
        }}
        data-manga-fx-engine="roughjs-mit-v2"
      />

      {inkStrokes.length > 0 && (
        <svg
          viewBox="0 0 400 640"
          preserveAspectRatio="none"
          className="absolute inset-0 w-full h-full"
          data-ink-engine="perfect-freehand-mit"
        >
          {inkStrokes.map((s) => (
            <path
              key={s.id}
              d={s.path}
              fill={s.color}
              fillOpacity={s.opacity ?? 0.92}
            />
          ))}
        </svg>
      )}
    </div>
  );
}

interface PanelInkPadProps {
  color: string;
  size: number;
  onAddStroke: (stroke: FreehandInkStroke) => void;
}

/**
 * Interactive pressure-sensitive ink brush overlay powered by
 * `perfect-freehand` (MIT) for sketching comic guides, action arrows, or ink slashes.
 */
export function PanelInkPad({ color, size, onAddStroke }: PanelInkPadProps) {
  const [points, setPoints] = useState<number[][]>([]);
  const drawingRef = useRef(false);

  const toNormalized = (e: React.PointerEvent<SVGSVGElement>): [number, number, number] => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 400;
    const y = ((e.clientY - rect.top) / Math.max(1, rect.height)) * 640;
    return [x, y, e.pressure > 0 ? e.pressure : 0.5];
  };

  const livePath =
    points.length > 1
      ? getSvgPathFromStroke(
          getStroke(points, {
            size,
            thinning: 0.65,
            smoothing: 0.55,
            streamline: 0.5,
          }),
        )
      : "";

  return (
    <svg
      viewBox="0 0 400 640"
      preserveAspectRatio="none"
      className="absolute inset-0 w-full h-full z-20 touch-none cursor-crosshair"
      onPointerDown={(e) => {
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        drawingRef.current = true;
        setPoints([toNormalized(e)]);
      }}
      onPointerMove={(e) => {
        if (!drawingRef.current) return;
        e.stopPropagation();
        setPoints((prev) => [...prev, toNormalized(e)]);
      }}
      onPointerUp={(e) => {
        if (!drawingRef.current) return;
        e.stopPropagation();
        drawingRef.current = false;
        const finalPts = [...points, toNormalized(e)];
        if (finalPts.length >= 2) {
          const d = getSvgPathFromStroke(
            getStroke(finalPts, {
              size,
              thinning: 0.65,
              smoothing: 0.55,
              streamline: 0.5,
            }),
          );
          if (d) {
            onAddStroke({
              id: `ink-${Date.now()}`,
              path: d,
              color,
              opacity: 0.94,
            });
          }
        }
        setPoints([]);
      }}
      onPointerCancel={() => {
        drawingRef.current = false;
        setPoints([]);
      }}
    >
      {livePath && <path d={livePath} fill={color} fillOpacity={0.85} />}
    </svg>
  );
}
