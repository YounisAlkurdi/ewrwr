import type { ReactionStickerKind, ReactionStickerSpec } from "../types/studio";
import { getReactionStickerMeta, REACTION_STICKER_CATALOG } from "../lib/reactionStickers";

interface ReactionStickerLayerProps {
  stickers?: ReactionStickerSpec[];
  interactive?: boolean;
  selectedId?: string | null;
  onSelect?: (id: string | null) => void;
  onPointerDown?: (sticker: ReactionStickerSpec, e: React.PointerEvent<HTMLDivElement>) => void;
  onUpdate?: (id: string, patch: Partial<ReactionStickerSpec>) => void;
  onDelete?: (id: string) => void;
}

function ReactionVectorGlyph({ kind, color }: { kind: ReactionStickerKind; color?: string }) {
  const ink = color || getReactionStickerMeta(kind).defaultColor;

  switch (kind) {
    case "pause-ticks":
      return (
        <>
          <g stroke="#ffffff" strokeWidth={7.4} strokeLinecap="round" fill="none">
            <path d="M17 11 L26 15" />
            <path d="M23 24 L33 27" />
            <path d="M23 39 L33 38" />
            <path d="M17 52 L26 48" />
          </g>
          <g stroke={ink} strokeWidth={3.9} strokeLinecap="round" fill="none">
            <path d="M17 11 L26 15" />
            <path d="M23 24 L33 27" />
            <path d="M23 39 L33 38" />
            <path d="M17 52 L26 48" />
          </g>
        </>
      );
    case "shock-lines":
      return (
        <>
          <g stroke="#ffffff" strokeWidth={4.4} strokeLinecap="round" fill="none">
            <path d="M16 14 L28 24" />
            <path d="M36 9 L36 22" />
            <path d="M51 20 L40 28" />
            <path d="M49 42 L39 38" />
          </g>
          <g stroke={ink} strokeWidth={2.3} strokeLinecap="round" fill="none">
            <path d="M16 14 L28 24" />
            <path d="M36 9 L36 22" />
            <path d="M51 20 L40 28" />
            <path d="M49 42 L39 38" />
          </g>
        </>
      );
    case "sweatdrop":
      return (
        <>
          <path
            d="M32 8 C24 22, 18 32, 18 41 A14 14 0 0 0 46 41 C46 32, 40 22, 32 8 Z"
            fill={ink}
            stroke="#ffffff"
            strokeWidth={4}
            strokeLinejoin="round"
          />
          <path
            d="M32 8 C24 22, 18 32, 18 41 A14 14 0 0 0 46 41 C46 32, 40 22, 32 8 Z"
            fill={ink}
            stroke="#0f172a"
            strokeWidth={2.2}
            strokeLinejoin="round"
          />
          <path
            d="M25 39 C25 34, 28 29, 30 26"
            stroke="#ffffff"
            strokeWidth={2.4}
            strokeLinecap="round"
            fill="none"
          />
        </>
      );
    case "anger-vein":
      return (
        <>
          <g stroke="#ffffff" strokeWidth={5.2} strokeLinecap="round" strokeLinejoin="round" fill="none">
            <path d="M19 26 Q28 28 26 17" />
            <path d="M38 17 Q36 28 45 26" />
            <path d="M19 38 Q28 36 26 47" />
            <path d="M38 47 Q36 36 45 38" />
          </g>
          <g stroke={ink} strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" fill="none">
            <path d="M19 26 Q28 28 26 17" />
            <path d="M38 17 Q36 28 45 26" />
            <path d="M19 38 Q28 36 26 47" />
            <path d="M38 47 Q36 36 45 38" />
          </g>
        </>
      );
    case "question-mark":
      return (
        <text
          x={32}
          y={48}
          textAnchor="middle"
          fontFamily="Alexandria, Plus Jakarta Sans, sans-serif"
          fontSize={44}
          fontWeight={900}
          fill={ink}
          stroke="#ffffff"
          strokeWidth={6}
          strokeLinejoin="round"
          paintOrder="stroke fill"
        >
          ؟
        </text>
      );
    case "exclamation":
      return (
        <text
          x={32}
          y={49}
          textAnchor="middle"
          fontFamily="Alexandria, Plus Jakarta Sans, sans-serif"
          fontSize={46}
          fontWeight={900}
          fill={ink}
          stroke="#ffffff"
          strokeWidth={6}
          strokeLinejoin="round"
          paintOrder="stroke fill"
        >
          !
        </text>
      );
    case "gloom-lines":
      return (
        <>
          <g stroke="#ffffff" strokeWidth={4} strokeLinecap="round">
            <line x1={18} y1={10} x2={18} y2={54} />
            <line x1={27} y1={8} x2={27} y2={56} />
            <line x1={36} y1={11} x2={36} y2={52} />
            <line x1={45} y1={14} x2={45} y2={48} />
          </g>
          <g stroke={ink} strokeWidth={2.2} strokeLinecap="round" opacity={0.88}>
            <line x1={18} y1={10} x2={18} y2={54} />
            <line x1={27} y1={8} x2={27} y2={56} />
            <line x1={36} y1={11} x2={36} y2={52} />
            <line x1={45} y1={14} x2={45} y2={48} />
          </g>
        </>
      );
    case "sparkle":
      return (
        <>
          <path
            d="M32 6 L37 25 L56 30 L37 35 L32 54 L27 35 L8 30 L27 25 Z"
            fill={ink}
            stroke="#ffffff"
            strokeWidth={4.2}
            strokeLinejoin="round"
          />
          <path
            d="M32 6 L37 25 L56 30 L37 35 L32 54 L27 35 L8 30 L27 25 Z"
            fill={ink}
            stroke="#0f172a"
            strokeWidth={1.6}
            strokeLinejoin="round"
          />
          <path
            d="M51 10 L53 16 L59 18 L53 20 L51 26 L49 20 L43 18 L49 16 Z"
            fill="#fef08a"
            stroke="#0f172a"
            strokeWidth={1.2}
            strokeLinejoin="round"
          />
        </>
      );
    case "sigh-puff":
      return (
        <>
          <g fill="none" stroke="#ffffff" strokeWidth={4.6} strokeLinecap="round">
            <path d="M16 32 Q28 24 38 30 Q46 34 42 42" />
            <path d="M22 44 Q32 39 38 45" />
          </g>
          <g fill="none" stroke={ink} strokeWidth={2.4} strokeLinecap="round">
            <path d="M16 32 Q28 24 38 30 Q46 34 42 42" />
            <path d="M22 44 Q32 39 38 45" />
          </g>
        </>
      );
  }
}

export function ReactionStickerLayer({
  stickers,
  interactive = false,
  selectedId,
  onSelect,
  onPointerDown,
  onUpdate,
  onDelete,
}: ReactionStickerLayerProps) {
  if (!stickers || stickers.length === 0) return null;

  const selectedSticker =
    interactive && selectedId ? stickers.find((s) => s.id === selectedId) : undefined;

  return (
    <div className="absolute inset-0 pointer-events-none overflow-visible" data-reaction-layer="true">
      {stickers.map((st) => {
        const meta = getReactionStickerMeta(st.kind);
        const scale = st.scale ?? 1;
        const rot = st.rotation ?? 0;
        const flip = st.flipX ? -1 : 1;
        const isSel = interactive && selectedId === st.id;
        return (
          <div
            key={st.id}
            data-sifr-reaction-id={st.id}
            data-reaction-kind={st.kind}
            aria-label={meta.labelAr}
            title={interactive ? `${meta.labelAr} — اسحب للتحريك` : meta.labelAr}
            onPointerDown={(e) => {
              if (interactive && onPointerDown) {
                onPointerDown(st, e);
              }
            }}
            onClick={(e) => {
              if (interactive && onSelect) {
                e.stopPropagation();
                onSelect(st.id);
              }
            }}
            style={{
              position: "absolute",
              left: `${st.xPercent}%`,
              top: `${st.yPercent}%`,
              width: "12%",
              minWidth: "42px",
              maxWidth: "74px",
              zIndex: isSel ? 22 : 12,
              transform: `scale(${scale}) rotate(${rot}deg) scaleX(${flip})`,
              transformOrigin: "center center",
            }}
            className={`aspect-square select-none ${
              interactive
                ? "pointer-events-auto cursor-move touch-none"
                : "pointer-events-none"
            } ${isSel ? "ring-2 ring-accent rounded-md bg-white/10" : ""}`}
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 64 64"
              className="w-full h-full overflow-visible drop-shadow-[0_1px_2px_rgba(0,0,0,0.35)]"
            >
              <ReactionVectorGlyph kind={st.kind} color={st.color} />
            </svg>
          </div>
        );
      })}

      {interactive && selectedSticker && onUpdate && (
        <div
          dir="rtl"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          style={{
            left: `${Math.max(4, Math.min(48, selectedSticker.xPercent))}%`,
            top:
              selectedSticker.yPercent < 18
                ? `calc(${Math.min(82, selectedSticker.yPercent + 14)}%)`
                : `${Math.max(2, selectedSticker.yPercent - 11)}%`,
            zIndex: 46,
          }}
          className="absolute pointer-events-auto flex flex-wrap items-center gap-1 px-2 py-1 rounded-md bg-slate-950/95 text-slate-100 border border-slate-700 shadow-lg text-[10px] whitespace-nowrap"
        >
          <select
            aria-label="نوع ملصق رد الفعل"
            value={selectedSticker.kind}
            onChange={(e) => {
              const nextKind = e.target.value as ReactionStickerKind;
              onUpdate(selectedSticker.id, {
                kind: nextKind,
                color: getReactionStickerMeta(nextKind).defaultColor,
                autoPlaced: false,
              });
            }}
            className="bg-slate-900 border border-slate-700 rounded px-1.5 py-0.5 text-[10px] text-slate-100 cursor-pointer"
          >
            {REACTION_STICKER_CATALOG.map((m) => (
              <option key={m.kind} value={m.kind}>
                {m.labelAr}
              </option>
            ))}
          </select>
          <button
            type="button"
            title="تصغير الملصق"
            onClick={() =>
              onUpdate(selectedSticker.id, {
                scale: Math.max(0.55, Number(((selectedSticker.scale ?? 1) - 0.15).toFixed(2))),
                autoPlaced: false,
              })
            }
            className="px-1.5 py-0.5 rounded hover:bg-slate-800 cursor-pointer"
          >
            -
          </button>
          <button
            type="button"
            title="تكبير الملصق"
            onClick={() =>
              onUpdate(selectedSticker.id, {
                scale: Math.min(1.8, Number(((selectedSticker.scale ?? 1) + 0.15).toFixed(2))),
                autoPlaced: false,
              })
            }
            className="px-1.5 py-0.5 rounded hover:bg-slate-800 cursor-pointer"
          >
            +
          </button>
          <button
            type="button"
            title="عكس الاتجاه"
            onClick={() =>
              onUpdate(selectedSticker.id, {
                flipX: !selectedSticker.flipX,
                autoPlaced: false,
              })
            }
            className="px-1.5 py-0.5 rounded hover:bg-slate-800 cursor-pointer"
          >
            عكس
          </button>
          <button
            type="button"
            title="تدوير"
            onClick={() =>
              onUpdate(selectedSticker.id, {
                rotation: ((selectedSticker.rotation ?? 0) + 12) % 48,
                autoPlaced: false,
              })
            }
            className="px-1.5 py-0.5 rounded hover:bg-slate-800 cursor-pointer"
          >
            ↻
          </button>
          {onDelete && (
            <button
              type="button"
              title="حذف الملصق"
              onClick={() => {
                onDelete(selectedSticker.id);
                onSelect?.(null);
              }}
              className="px-1.5 py-0.5 rounded hover:bg-red-600/30 text-red-300 cursor-pointer"
            >
              حذف
            </button>
          )}
          <button
            type="button"
            title="إغلاق الشريط"
            onClick={() => onSelect?.(null)}
            className="px-1.5 py-0.5 rounded hover:bg-slate-800 text-slate-400 cursor-pointer"
          >
            ×
          </button>
        </div>
      )}
    </div>
  );
}
