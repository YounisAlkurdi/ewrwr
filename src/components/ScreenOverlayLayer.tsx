import { CheckCheck, Clock, FileText, MapPin, MessageSquare, Newspaper, PhoneCall, ShieldAlert, Video } from "lucide-react";
import type React from "react";
import { computeAnalogClockAngles } from "../lib/clockOverlayMath";
import type { LanguageMode, ScreenOverlayMessage, ScreenOverlaySpec } from "../types/studio";

interface ScreenOverlayLayerProps {
  overlays?: ScreenOverlaySpec[];
  languageMode?: LanguageMode;
  interactive?: boolean;
  selectedId?: string | null;
  onOverlayPointerDown?: (overlay: ScreenOverlaySpec, e: React.PointerEvent) => void;
}

const THEME_STYLES: Record<
  NonNullable<ScreenOverlaySpec["theme"]>,
  { bg: string; border: string; text: string; muted: string; accent: string }
> = {
  dark: {
    bg: "rgba(9, 13, 22, 0.96)",
    border: "rgba(148, 163, 184, 0.4)",
    text: "#f8fafc",
    muted: "#94a3b8",
    accent: "#38bdf8",
  },
  light: {
    bg: "rgba(252, 250, 245, 0.97)",
    border: "rgba(30, 41, 59, 0.55)",
    text: "#0f172a",
    muted: "#475569",
    accent: "#b45309",
  },
  amber: {
    bg: "rgba(18, 14, 9, 0.96)",
    border: "rgba(217, 169, 89, 0.65)",
    text: "#fef3c7",
    muted: "#d6b984",
    accent: "#f59e0b",
  },
  crimson: {
    bg: "rgba(26, 9, 13, 0.96)",
    border: "rgba(244, 63, 94, 0.6)",
    text: "#ffe4e6",
    muted: "#fda4af",
    accent: "#fb7185",
  },
};

function resolveOverlayBody(ov: ScreenOverlaySpec, mode: LanguageMode): { primary: string; secondary?: string; dir: "rtl" | "ltr" } {
  const ar = (ov.bodyAr || "").trim();
  const en = (ov.bodyEn || "").trim();
  if (mode === "en") {
    return { primary: en || ar, dir: en ? "ltr" : "rtl" };
  }
  if (mode === "both" && ar && en) {
    return { primary: ar, secondary: en, dir: "rtl" };
  }
  return { primary: ar || en, dir: ar ? "rtl" : "ltr" };
}

/**
 * Parses either structured `ov.messages` or multi-line `"المرسل: النص"` / `">> ..."` / `"<< ..."`
 * lines into two-way smartphone chat turns (`incoming` vs `outgoing` vs `system`).
 */
export function parseChatMessages(
  ov: ScreenOverlaySpec,
  mode: LanguageMode,
): Array<{ id: string; sender?: string; text: string; side: "incoming" | "outgoing" | "system"; timestampText?: string }> {
  if (Array.isArray(ov.messages) && ov.messages.length > 0) {
    return ov.messages
      .map((m: ScreenOverlayMessage, idx: number) => {
        const legacy = m as ScreenOverlayMessage & { textAr?: string; textEn?: string; timestampText?: string };
        const text =
          mode === "en"
            ? (legacy.textEn || m.text || legacy.textAr || "").trim()
            : (m.text || legacy.textAr || legacy.textEn || "").trim();
        return {
          id: m.id || `msg-${idx}`,
          sender: m.sender,
          text,
          side: m.side || "incoming",
          timestampText: m.time || legacy.timestampText,
        };
      })
      .filter((m) => Boolean(m.text));
  }

  const body = resolveOverlayBody(ov, mode).primary;
  if (!body) return [];
  const rawLines = body
    .split(/\n+/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (rawLines.length <= 1 && !/^(>>|<<|أنت:|أنا:|Me:|You:)/i.test(rawLines[0] || "")) {
    return [];
  }

  const speakerOrder: string[] = [];
  const outKeywords = /^(أنت|أنا|البطل|رد|me|self|you|>>)$/i;

  return rawLines.map((line, idx) => {
    if (line.startsWith(">>")) {
      return { id: `msg-${idx}`, text: line.slice(2).trim(), side: "outgoing" as const };
    }
    if (line.startsWith("<<")) {
      return { id: `msg-${idx}`, text: line.slice(2).trim(), side: "incoming" as const };
    }
    const colonMatch = line.match(/^([^:]{2,24}):\s*(.+)$/);
    if (colonMatch) {
      const speaker = colonMatch[1].trim();
      const text = colonMatch[2].trim();
      if (outKeywords.test(speaker)) {
        return { id: `msg-${idx}`, sender: speaker, text, side: "outgoing" as const };
      }
      if (!speakerOrder.includes(speaker)) speakerOrder.push(speaker);
      const isSecondSpeaker = speakerOrder.indexOf(speaker) % 2 === 1;
      return {
        id: `msg-${idx}`,
        sender: speaker,
        text,
        side: isSecondSpeaker ? ("outgoing" as const) : ("incoming" as const),
      };
    }
    return {
      id: `msg-${idx}`,
      text: line,
      side: idx % 2 === 1 ? ("outgoing" as const) : ("incoming" as const),
    };
  });
}

/**
 * Code-rendered crisp Arabic/English UI screens, pocket watches, documents, CCTV stamps,
 * and notifications overlaid directly over clean blank surfaces drawn by image models.
 * Zero extra image generation cost; identical across Editor, Reader, and Canvas export.
 */
export function ScreenOverlayLayer({
  overlays,
  languageMode = "ar",
  interactive = false,
  selectedId,
  onOverlayPointerDown,
}: ScreenOverlayLayerProps) {
  if (!overlays || overlays.length === 0) return null;

  return (
    <div className="absolute inset-0 pointer-events-none" style={{ zIndex: 12 }}>
      {overlays.map((ov) => {
        const theme =
          THEME_STYLES[
            ov.theme ||
              (ov.template === "document" || ov.template === "news-feed" || ov.template === "comments-thread"
                ? "light"
                : "dark")
          ];
        const body = resolveOverlayBody(ov, languageMode);
        const rot = typeof ov.rotation === "number" ? ov.rotation : 0;
        const opacity = typeof ov.opacity === "number" ? Math.max(0.2, Math.min(1, ov.opacity)) : 1;
        const isSelected = selectedId === ov.id;

        const isClockOrBadge = ov.template === "clock" || ov.template === "cctv";
        const resolvedWidthPct = isClockOrBadge
          ? Math.max(18, Math.min(82, ov.widthPercent || 24))
          : Math.max(36, Math.min(92, ov.widthPercent || 46));
        const clampedLeftPct = Math.max(2, Math.min(98 - resolvedWidthPct, ov.xPercent || 6));

        const baseStyle: React.CSSProperties = {
          position: "absolute",
          left: `${clampedLeftPct}%`,
          top: `${ov.yPercent}%`,
          width: `${resolvedWidthPct}%`,
          minWidth: isClockOrBadge ? undefined : "164px",
          maxWidth: "94%",
          transform: rot !== 0 ? `rotate(${rot}deg)` : undefined,
          opacity,
          background: theme.bg,
          borderColor: isSelected ? "#f59e0b" : theme.border,
          color: theme.text,
          boxShadow: isSelected
            ? "0 0 0 2px rgba(245,158,11,0.55), 0 12px 30px rgba(0,0,0,0.55)"
            : "0 10px 26px rgba(0,0,0,0.52), 0 0 18px rgba(56,189,248,0.12)",
        };

        const interactiveCls = interactive
          ? "pointer-events-auto cursor-move touch-none"
          : "pointer-events-none";

        if (ov.template === "clock") {
          const isAnalog = ov.clockStyle === "analog";
          if (isAnalog) {
            const angles = computeAnalogClockAngles(ov.timestampText);
            const clockTheme = ov.theme || "amber";
            const dialFace =
              clockTheme === "light"
                ? "#faf6ec"
                : clockTheme === "amber"
                  ? "#f4ecdc"
                  : clockTheme === "crimson"
                    ? "#1f0e13"
                    : "#11161f";
            const dialTick =
              clockTheme === "light" || clockTheme === "amber" ? "#292524" : "#cbd5e1";
            const handMain =
              clockTheme === "light" || clockTheme === "amber" ? "#1c1917" : "#f8fafc";
            const bezelRing =
              clockTheme === "amber"
                ? "#b58946"
                : clockTheme === "crimson"
                  ? "#be123c"
                  : clockTheme === "light"
                    ? "#475569"
                    : "#64748b";
            return (
              <div
                key={ov.id}
                data-sifr-overlay-id={ov.id}
                style={{
                  position: "absolute",
                  left: `${ov.xPercent}%`,
                  top: `${ov.yPercent}%`,
                  width: `${Math.max(12, Math.min(82, ov.widthPercent || 22))}%`,
                  transform: rot !== 0 ? `rotate(${rot}deg)` : undefined,
                  opacity,
                }}
                onPointerDown={(e) => interactive && onOverlayPointerDown?.(ov, e)}
                dir="ltr"
                className={`flex flex-col items-center select-none ${interactiveCls}`}
              >
                <svg
                  viewBox="0 0 120 120"
                  className="w-full h-auto drop-shadow-[0_6px_14px_rgba(0,0,0,0.48)]"
                  aria-label={`Analog clock showing ${angles.formattedTime}`}
                >
                  <circle
                    cx="60"
                    cy="60"
                    r="56"
                    fill={dialFace}
                    stroke={isSelected ? "#f59e0b" : bezelRing}
                    strokeWidth={isSelected ? "5.5" : "4.5"}
                  />
                  <circle
                    cx="60"
                    cy="60"
                    r="50.5"
                    fill="none"
                    stroke={bezelRing}
                    strokeOpacity="0.4"
                    strokeWidth="1"
                  />
                  {Array.from({ length: 12 }).map((_, idx) => {
                    const isQuarter = idx % 3 === 0;
                    const deg = idx * 30;
                    return (
                      <line
                        key={idx}
                        x1="60"
                        y1={isQuarter ? "13" : "15"}
                        x2="60"
                        y2={isQuarter ? "22" : "19.5"}
                        stroke={dialTick}
                        strokeWidth={isQuarter ? "2.6" : "1.5"}
                        strokeLinecap="round"
                        transform={`rotate(${deg} 60 60)`}
                      />
                    );
                  })}
                  <line
                    x1="60"
                    y1="65"
                    x2="60"
                    y2="34"
                    stroke={handMain}
                    strokeWidth="4.2"
                    strokeLinecap="round"
                    transform={`rotate(${angles.hourDeg} 60 60)`}
                  />
                  <line
                    x1="60"
                    y1="67"
                    x2="60"
                    y2="20"
                    stroke={handMain}
                    strokeWidth="2.6"
                    strokeLinecap="round"
                    transform={`rotate(${angles.minuteDeg} 60 60)`}
                  />
                  {angles.hasSeconds && (
                    <line
                      x1="60"
                      y1="72"
                      x2="60"
                      y2="17"
                      stroke={theme.accent}
                      strokeWidth="1.2"
                      strokeLinecap="round"
                      transform={`rotate(${angles.secondDeg} 60 60)`}
                    />
                  )}
                  <circle cx="60" cy="60" r="4" fill={bezelRing} />
                  <circle cx="60" cy="60" r="1.8" fill={handMain} />
                </svg>
                {(ov.title || body.primary) && (
                  <div
                    className="mt-1 px-1.5 py-0.5 rounded text-[9px] leading-tight text-center font-medium tabular-nums"
                    style={{
                      background: theme.bg,
                      color: theme.text,
                      border: `1px solid ${theme.border}`,
                    }}
                  >
                    {ov.title && <span className="block tracking-wider">{ov.title}</span>}
                    {body.primary && (
                      <span dir={body.dir} style={{ color: theme.muted }}>
                        {body.primary}
                      </span>
                    )}
                  </div>
                )}
              </div>
            );
          }

          return (
            <div
              key={ov.id}
              data-sifr-overlay-id={ov.id}
              style={baseStyle}
              onPointerDown={(e) => interactive && onOverlayPointerDown?.(ov, e)}
              dir="ltr"
              className={`rounded-xl border px-3 py-2 text-center backdrop-blur-sm select-none ${interactiveCls}`}
            >
              <div className="flex items-center justify-center gap-1.5 text-[10px] uppercase tracking-widest opacity-80" style={{ color: theme.accent }}>
                <Clock className="w-3 h-3" />
                <span>{ov.title || "STOPPED TIME"}</span>
              </div>
              <div className="mt-0.5 font-mono text-xl md:text-2xl font-bold tracking-[0.14em] tabular-nums">
                {ov.timestampText || "23:49"}
              </div>
              {body.primary && (
                <div dir={body.dir} className="mt-0.5 text-[10px] leading-snug" style={{ color: theme.muted }}>
                  {body.primary}
                </div>
              )}
            </div>
          );
        }

        if (ov.template === "cctv") {
          return (
            <div
              key={ov.id}
              data-sifr-overlay-id={ov.id}
              style={{ ...baseStyle, background: "rgba(5, 8, 12, 0.82)" }}
              onPointerDown={(e) => interactive && onOverlayPointerDown?.(ov, e)}
              dir="ltr"
              className={`rounded border px-2.5 py-1.5 font-mono text-[10px] select-none ${interactiveCls}`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1 text-rose-400 font-bold">
                  <span className="w-1.5 h-1.5 rounded-full bg-rose-500 animate-pulse" />
                  <Video className="w-3 h-3" />
                  {ov.title || "CAM-04"}
                </span>
                <span className="tabular-nums text-slate-200">{ov.timestampText || "23:49:12"}</span>
              </div>
              {body.primary && (
                <div dir={body.dir} className="mt-1 text-[10px] text-slate-300 leading-snug">
                  {body.primary}
                </div>
              )}
            </div>
          );
        }

        if (ov.template === "news-feed") {
          const newsItems =
            Array.isArray(ov.items) && ov.items.length > 0
              ? ov.items
              : body.primary
                  .split(/\n+/)
                  .map((line) => line.trim())
                  .filter(Boolean)
                  .slice(0, 4)
                  .map((headline) => ({ headline, meta: ov.subtitle || "تغطية إعلامية", thumbnailUrl: null }));
          return (
            <div
              key={ov.id}
              data-sifr-overlay-id={ov.id}
              style={{
                ...baseStyle,
                background: ov.theme === "dark" ? "rgba(15, 23, 42, 0.96)" : "linear-gradient(135deg, #f8fafc 0%, #e2e8f0 100%)",
                transform: rot !== 0 ? `rotate(${rot}deg)` : "rotate(-2deg)",
              }}
              onPointerDown={(e) => interactive && onOverlayPointerDown?.(ov, e)}
              dir={body.dir}
              className={`rounded-md border p-3 select-none ${interactiveCls}`}
            >
              <div className="flex items-center justify-between gap-2 pb-1.5 mb-2 border-b border-slate-400/40">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-bold">
                  <Newspaper className="w-3.5 h-3.5" style={{ color: theme.accent }} />
                  <span>{ov.title || "أخبار عاجلة"}</span>
                </span>
                {ov.timestampText && (
                  <span dir="ltr" className="text-[10px] font-mono tabular-nums opacity-75">
                    {ov.timestampText}
                  </span>
                )}
              </div>
              <div className="space-y-2">
                {newsItems.map((it, idx) => (
                  <div key={idx} className="flex items-center gap-2.5">
                    {it.thumbnailUrl ? (
                      <img
                        src={it.thumbnailUrl}
                        alt=""
                        className="w-12 h-8 shrink-0 rounded-sm object-cover border border-slate-400/40"
                      />
                    ) : (
                      <div className="w-12 h-8 shrink-0 rounded-sm bg-gradient-to-br from-slate-800 via-slate-600 to-amber-500/70 border border-slate-400/40" />
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="text-[11px] font-bold leading-snug line-clamp-2">{it.headline}</p>
                      {it.meta && <p className="text-[9px] opacity-65 truncate">{it.meta}</p>}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          );
        }

        if (ov.template === "comments-thread") {
          const commentItems =
            Array.isArray(ov.items) && ov.items.length > 0
              ? ov.items
              : body.primary
                  .split(/\n+/)
                  .map((line) => line.trim())
                  .filter(Boolean)
                  .slice(0, 5)
                  .map((headline, idx) => ({
                    headline,
                    meta: ov.subtitle || "",
                    repliesCount: Math.max(2, (idx + 1) * 5),
                  }));
          return (
            <div
              key={ov.id}
              data-sifr-overlay-id={ov.id}
              style={{
                ...baseStyle,
                background: ov.theme === "dark" ? "rgba(15, 23, 42, 0.96)" : "rgba(255, 255, 255, 0.97)",
              }}
              onPointerDown={(e) => interactive && onOverlayPointerDown?.(ov, e)}
              dir={body.dir}
              className={`rounded-md border overflow-hidden select-none ${interactiveCls}`}
            >
              {(ov.title || ov.sender) && (
                <div className="flex items-center justify-between gap-2 px-3 py-1.5 border-b border-slate-300/60 bg-slate-100/80 dark:bg-slate-900/60">
                  <span className="inline-flex items-center gap-1.5 text-[10px] font-bold text-slate-800">
                    <MessageSquare className="w-3 h-3" style={{ color: theme.accent }} />
                    <span>{ov.title || ov.sender || "تعليقات القرّاء"}</span>
                  </span>
                  <span className="text-[9px] text-slate-500 tabular-nums">
                    {commentItems.length}
                  </span>
                </div>
              )}
              <div className="divide-y divide-slate-300/60">
                {commentItems.map((it, idx) => (
                  <div key={idx} className="px-3 py-2 space-y-1">
                    <p className="text-[11px] font-medium leading-snug text-slate-900" style={{ color: theme.text }}>
                      {it.headline}
                    </p>
                    <div className="flex items-center justify-between text-[9px]" style={{ color: theme.muted }}>
                      <span>{it.meta || ""}</span>
                      <span className="font-mono tabular-nums">الردود {it.repliesCount ?? 0}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          );
        }

        const chatTurns = ov.template === "chat" ? parseChatMessages(ov, languageMode) : [];
        if (ov.template === "chat" && chatTurns.length > 0) {
          return (
            <div
              key={ov.id}
              data-sifr-overlay-id={ov.id}
              style={baseStyle}
              onPointerDown={(e) => interactive && onOverlayPointerDown?.(ov, e)}
              dir={body.dir}
              className={`rounded-xl border overflow-hidden backdrop-blur-sm select-none ${interactiveCls}`}
            >
              <div
                className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 px-3 py-1.5 border-b"
                style={{ borderColor: theme.border, background: "rgba(15, 23, 42, 0.35)" }}
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" />
                  <span className="text-[11px] font-bold leading-tight break-words">
                    {ov.sender || ov.title || "محادثة"}
                  </span>
                </div>
                {ov.timestampText && (
                  <span dir="ltr" className="text-[10px] font-mono tabular-nums shrink-0" style={{ color: theme.muted }}>
                    {ov.timestampText}
                  </span>
                )}
              </div>
              <div className="p-2.5 space-y-1.5">
                {chatTurns.map((turn) => {
                  if (turn.side === "system") {
                    return (
                      <div key={turn.id} className="text-center text-[9.5px] opacity-75 py-0.5">
                        {turn.text}
                      </div>
                    );
                  }
                  const isOut = turn.side === "outgoing";
                  return (
                    <div
                      key={turn.id}
                      className={`flex flex-col ${isOut ? "items-start" : "items-end"}`}
                    >
                      {turn.sender && (
                        <span className="text-[9px] font-semibold opacity-70 mb-0.5 px-1">
                          {turn.sender}
                        </span>
                      )}
                      <div
                        className={`max-w-[86%] rounded-xl px-2.5 py-1.5 text-[11px] leading-snug border ${
                          isOut
                            ? "bg-sky-500/20 border-sky-400/45 text-inherit rounded-tr-sm"
                            : "bg-slate-700/35 border-slate-500/40 text-inherit rounded-tl-sm"
                        }`}
                      >
                        <p className="whitespace-pre-line font-medium">{turn.text}</p>
                        <div className="mt-0.5 flex items-center justify-end gap-1 text-[8.5px] opacity-65 font-mono">
                          {turn.timestampText && <span>{turn.timestampText}</span>}
                          {isOut && <CheckCheck className="w-2.5 h-2.5 text-sky-400" />}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        }

        const Icon =
          ov.template === "call"
            ? PhoneCall
            : ov.template === "document"
              ? FileText
              : ov.template === "map"
                ? MapPin
                : ov.template === "notification"
                  ? ShieldAlert
                  : MessageSquare;

        return (
          <div
            key={ov.id}
            data-sifr-overlay-id={ov.id}
            style={baseStyle}
            onPointerDown={(e) => interactive && onOverlayPointerDown?.(ov, e)}
            dir={body.dir}
            className={`rounded-xl border px-3 py-2.5 backdrop-blur-sm select-none ${interactiveCls}`}
          >
            <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 pb-1.5 mb-1.5 border-b" style={{ borderColor: theme.border }}>
              <div className="flex items-center gap-1.5 min-w-0">
                <Icon className="w-3.5 h-3.5 shrink-0" style={{ color: theme.accent }} />
                <span className="text-[11px] font-bold leading-tight break-words">
                  {ov.sender || ov.title || (ov.template === "document" ? "تقرير رسمي" : ov.template === "notification" ? "تنبيه أمني" : "رسالة واردة")}
                </span>
              </div>
              {ov.timestampText && (
                <span dir="ltr" className="text-[10px] font-mono tabular-nums shrink-0" style={{ color: theme.muted }}>
                  {ov.timestampText}
                </span>
              )}
            </div>
            {ov.subtitle && (
              <div className="text-[10px] font-semibold mb-1 leading-snug" style={{ color: theme.accent }}>
                {ov.subtitle}
              </div>
            )}
            <div className="text-[11.5px] md:text-[12.5px] leading-relaxed whitespace-pre-line font-medium">
              {body.primary}
            </div>
            {body.secondary && (
              <div dir="ltr" className="mt-1.5 pt-1 border-t text-[10px] leading-snug opacity-80" style={{ borderColor: theme.border }}>
                {body.secondary}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
