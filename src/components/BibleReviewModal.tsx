import {
  Box,
  Check,
  MapPin,
  Trash2,
  UserCheck,
  Users,
  X,
} from "lucide-react";
import { useMemo, useState } from "react";
import type {
  ExtractedBiblePayload,
  ExtractedCharacterInput,
  ExtractedEnvironmentInput,
  ExtractedPropCardInput,
} from "../lib/bibleExtractor";

interface ReviewCharacter extends ExtractedCharacterInput {
  _id: string;
  selected: boolean;
  offscreenOnly: boolean;
}

interface ReviewEnvironment extends ExtractedEnvironmentInput {
  _id: string;
  selected: boolean;
}

interface ReviewProp extends ExtractedPropCardInput {
  _id: string;
  selected: boolean;
}

interface BibleReviewModalProps {
  open: boolean;
  payload: ExtractedBiblePayload | null;
  sourceLabel?: string;
  onClose: () => void;
  onApprove: (approved: ExtractedBiblePayload) => void;
}

const OFFSCREEN_ROLE_REGEX = /مفقود|مختف|مذكور فقط|خارج الكادر|صوت عبر|غائب|ميت|راحل|مجهول الهوية/;

export function BibleReviewModal({
  open,
  payload,
  sourceLabel,
  onClose,
  onApprove,
}: BibleReviewModalProps) {
  const [activeTab, setActiveTab] = useState<"characters" | "environments" | "props">("characters");
  const [includeFacts, setIncludeFacts] = useState(true);

  const initialChars = useMemo<ReviewCharacter[]>(
    () =>
      (payload?.characters || []).map((c, idx) => {
        const maybeOffscreen = OFFSCREEN_ROLE_REGEX.test(`${c.role || ""} ${c.voiceNotes || ""}`);
        return {
          ...c,
          _id: `rev-ch-${idx}`,
          offscreenOnly: maybeOffscreen,
          selected: !maybeOffscreen,
        };
      }),
    [payload],
  );

  const initialEnvs = useMemo<ReviewEnvironment[]>(
    () =>
      (payload?.environments || []).map((e, idx) => ({
        ...e,
        _id: `rev-env-${idx}`,
        selected: true,
      })),
    [payload],
  );

  const initialProps = useMemo<ReviewProp[]>(
    () =>
      (payload?.propCards || []).map((p, idx) => ({
        ...p,
        _id: `rev-prop-${idx}`,
        selected: true,
      })),
    [payload],
  );

  const [chars, setChars] = useState<ReviewCharacter[]>(initialChars);
  const [envs, setEnvs] = useState<ReviewEnvironment[]>(initialEnvs);
  const [props, setProps] = useState<ReviewProp[]>(initialProps);

  // Sync local editable lists whenever modal receives a new payload object
  const [lastPayloadRef, setLastPayloadRef] = useState<ExtractedBiblePayload | null>(payload);
  if (payload !== lastPayloadRef) {
    setLastPayloadRef(payload);
    setChars(initialChars);
    setEnvs(initialEnvs);
    setProps(initialProps);
    setIncludeFacts(true);
    setActiveTab("characters");
  }

  if (!open || !payload) return null;

  const selectedCharCount = chars.filter((c) => c.selected).length;
  const selectedEnvCount = envs.filter((e) => e.selected).length;
  const selectedPropCount = props.filter((p) => p.selected).length;
  const totalFacts = (payload.worldFacts || []).length;
  const totalSelected =
    selectedCharCount +
    selectedEnvCount +
    selectedPropCount +
    (includeFacts ? totalFacts : 0);

  const handleConfirm = () => {
    const approvedChars = chars
      .filter((c) => c.selected && c.canonicalName.trim())
      .map(({ _id: _omitId, selected: _omitSel, offscreenOnly: _omitOff, ...rest }) => ({
        ...rest,
        canonicalName: rest.canonicalName.trim(),
      }));

    const approvedCharNames = new Set(approvedChars.map((c) => c.canonicalName.toLowerCase()));
    const approvedOutfits = (payload.outfits || []).filter((o) =>
      approvedCharNames.has(String(o.characterName || "").trim().toLowerCase()),
    );

    const approvedEnvs = envs
      .filter((e) => e.selected && e.name.trim())
      .map(({ _id: _omitId, selected: _omitSel, ...rest }) => ({
        ...rest,
        name: rest.name.trim(),
      }));

    const approvedProps = props
      .filter((p) => p.selected && p.name.trim())
      .map(({ _id: _omitId, selected: _omitSel, ...rest }) => ({
        ...rest,
        name: rest.name.trim(),
      }));

    onApprove({
      characters: approvedChars,
      outfits: approvedOutfits,
      environments: approvedEnvs,
      propCards: approvedProps,
      motionRules: payload.motionRules || [],
      worldFacts: includeFacts ? payload.worldFacts || [] : [],
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-label="مراجعة المراجع المقترحة قبل إضافتها للموسوعة"
    >
      <div className="bg-sheet border border-line rounded-xl w-full max-w-3xl max-h-[86vh] flex flex-col overflow-hidden text-ink">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 px-5 py-4 border-b border-line">
          <div className="space-y-1">
            <h3 className="font-display text-xl font-bold text-ink flex items-center gap-2">
              <UserCheck className="w-5 h-5 text-accent" />
              <span>مراجعة المراجع المقترحة قبل الإضافة للموسوعة</span>
            </h3>
            <p className="text-xs text-muted">
              راجع العناصر المستخرجة بالذكاء الاصطناعي وعدّل أي اسم أو دور أو ألغِ تحديد الشخصيات المذكورة فقط.
              {sourceLabel ? <span className="text-ink font-medium"> · {sourceLabel}</span> : null}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            className="p-1.5 rounded-md text-muted hover:text-ink hover:bg-subtle cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tab Strip */}
        <div className="flex items-center gap-1 px-5 pt-3 border-b border-line text-xs">
          <button
            type="button"
            onClick={() => setActiveTab("characters")}
            className={`inline-flex items-center gap-1.5 px-3 py-2 border-b-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              activeTab === "characters"
                ? "border-accent text-ink font-semibold"
                : "border-transparent text-muted hover:text-ink"
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            <span>الشخصيات</span>
            <span className="text-muted tabular-nums">({selectedCharCount}/{chars.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("environments")}
            className={`inline-flex items-center gap-1.5 px-3 py-2 border-b-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              activeTab === "environments"
                ? "border-accent text-ink font-semibold"
                : "border-transparent text-muted hover:text-ink"
            }`}
          >
            <MapPin className="w-3.5 h-3.5" />
            <span>المواقع</span>
            <span className="text-muted tabular-nums">({selectedEnvCount}/{envs.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("props")}
            className={`inline-flex items-center gap-1.5 px-3 py-2 border-b-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              activeTab === "props"
                ? "border-accent text-ink font-semibold"
                : "border-transparent text-muted hover:text-ink"
            }`}
          >
            <Box className="w-3.5 h-3.5" />
            <span>المقتنيات</span>
            <span className="text-muted tabular-nums">({selectedPropCount}/{props.length})</span>
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-5 space-y-3 bg-paper/40">
          {activeTab === "characters" && (
            chars.length === 0 ? (
              <div className="py-10 text-center text-xs text-muted">
                لم يقترح الذكاء الاصطناعي شخصيات جديدة.
              </div>
            ) : (
              chars.map((c) => (
                <div
                  key={c._id}
                  className={`p-3 rounded-lg border transition-colors ${
                    c.selected ? "bg-sheet border-line-strong" : "bg-paper border-line opacity-75"
                  }`}
                >
                  <div className="flex flex-wrap items-start gap-3">
                    <input
                      type="checkbox"
                      checked={c.selected}
                      onChange={(e) =>
                        setChars((prev) =>
                          prev.map((item) =>
                            item._id === c._id ? { ...item, selected: e.target.checked } : item,
                          ),
                        )
                      }
                      className="mt-2 h-4 w-4 accent-accent cursor-pointer shrink-0"
                    />
                    <div className="flex-1 min-w-[200px] grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[10px] text-muted mb-0.5">الاسم الكامل</label>
                        <input
                          type="text"
                          value={c.canonicalName}
                          onChange={(e) =>
                            setChars((prev) =>
                              prev.map((item) =>
                                item._id === c._id ? { ...item, canonicalName: e.target.value } : item,
                              ),
                            )
                          }
                          className="w-full px-2.5 py-1.5 text-xs bg-paper border border-line rounded text-ink font-semibold focus:outline-none focus:border-accent"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] text-muted mb-0.5">الدور الدرامي</label>
                        <input
                          type="text"
                          value={c.role || ""}
                          onChange={(e) =>
                            setChars((prev) =>
                              prev.map((item) =>
                                item._id === c._id ? { ...item, role: e.target.value } : item,
                              ),
                            )
                          }
                          placeholder="محقق، مراسلة، شاهد..."
                          className="w-full px-2.5 py-1.5 text-xs bg-paper border border-line rounded text-ink focus:outline-none focus:border-accent"
                        />
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0 pt-4 sm:pt-5">
                      <button
                        type="button"
                        onClick={() =>
                          setChars((prev) =>
                            prev.map((item) =>
                              item._id === c._id
                                ? {
                                    ...item,
                                    offscreenOnly: !item.offscreenOnly,
                                    selected: item.offscreenOnly ? item.selected : false,
                                  }
                                : item,
                            ),
                          )
                        }
                        className={`px-2 py-1 text-[11px] rounded border cursor-pointer whitespace-nowrap ${
                          c.offscreenOnly
                            ? "border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300"
                            : "border-line text-muted hover:text-ink"
                        }`}
                      >
                        {c.offscreenOnly ? "خارج الكادر / مذكور فقط" : "تمييز كمذكور فقط"}
                      </button>
                      <button
                        type="button"
                        aria-label={`حذف ${c.canonicalName}`}
                        onClick={() => setChars((prev) => prev.filter((item) => item._id !== c._id))}
                        className="p-1.5 text-muted hover:text-red-700 dark:hover:text-red-400 rounded hover:bg-subtle cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  {c.offscreenOnly && (
                    <p className="mt-2 mr-7 text-[11px] text-amber-800 dark:text-amber-300">
                      موسومة كشخصية مذكورة فقط أو خارج الكادر؛ أُلغي تحديدها افتراضيًا لمنع إضافتها لطاقم الرسم دون قصد.
                    </p>
                  )}
                  {c.visualFixed?.hair || c.visualFixed?.faceAndEyes ? (
                    <p className="mt-1.5 mr-7 text-[11px] text-muted">
                      ملامح مقترحة: {[c.visualFixed.hair, c.visualFixed.faceAndEyes, c.visualFixed.ageLook].filter(Boolean).join(" · ")}
                    </p>
                  ) : null}
                </div>
              ))
            )
          )}

          {activeTab === "environments" && (
            envs.length === 0 ? (
              <div className="py-10 text-center text-xs text-muted">
                لم يقترح الذكاء الاصطناعي مواقع جديدة.
              </div>
            ) : (
              envs.map((e) => (
                <div
                  key={e._id}
                  className={`p-3 rounded-lg border transition-colors ${
                    e.selected ? "bg-sheet border-line-strong" : "bg-paper border-line opacity-75"
                  }`}
                >
                  <div className="flex flex-wrap items-start gap-3">
                    <input
                      type="checkbox"
                      checked={e.selected}
                      onChange={(ev) =>
                        setEnvs((prev) =>
                          prev.map((item) =>
                            item._id === e._id ? { ...item, selected: ev.target.checked } : item,
                          ),
                        )
                      }
                      className="mt-2 h-4 w-4 accent-accent cursor-pointer shrink-0"
                    />
                    <div className="flex-1 min-w-[200px] grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[10px] text-muted mb-0.5">اسم الموقع</label>
                        <input
                          type="text"
                          value={e.name}
                          onChange={(ev) =>
                            setEnvs((prev) =>
                              prev.map((item) =>
                                item._id === e._id ? { ...item, name: ev.target.value } : item,
                              ),
                            )
                          }
                          className="w-full px-2.5 py-1.5 text-xs bg-paper border border-line rounded text-ink font-semibold focus:outline-none focus:border-accent"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] text-muted mb-0.5">المعالم والإضاءة</label>
                        <input
                          type="text"
                          value={e.landmarks || e.lightingDefault || ""}
                          onChange={(ev) =>
                            setEnvs((prev) =>
                              prev.map((item) =>
                                item._id === e._id ? { ...item, landmarks: ev.target.value } : item,
                              ),
                            )
                          }
                          className="w-full px-2.5 py-1.5 text-xs bg-paper border border-line rounded text-ink focus:outline-none focus:border-accent"
                        />
                      </div>
                    </div>
                    <button
                      type="button"
                      aria-label={`حذف ${e.name}`}
                      onClick={() => setEnvs((prev) => prev.filter((item) => item._id !== e._id))}
                      className="p-1.5 mt-4 text-muted hover:text-red-700 dark:hover:text-red-400 rounded hover:bg-subtle cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))
            )
          )}

          {activeTab === "props" && (
            props.length === 0 ? (
              <div className="py-10 text-center text-xs text-muted">
                لم يقترح الذكاء الاصطناعي مقتنيات رئيسية جديدة.
              </div>
            ) : (
              props.map((p) => (
                <div
                  key={p._id}
                  className={`p-3 rounded-lg border transition-colors ${
                    p.selected ? "bg-sheet border-line-strong" : "bg-paper border-line opacity-75"
                  }`}
                >
                  <div className="flex flex-wrap items-start gap-3">
                    <input
                      type="checkbox"
                      checked={p.selected}
                      onChange={(ev) =>
                        setProps((prev) =>
                          prev.map((item) =>
                            item._id === p._id ? { ...item, selected: ev.target.checked } : item,
                          ),
                        )
                      }
                      className="mt-2 h-4 w-4 accent-accent cursor-pointer shrink-0"
                    />
                    <div className="flex-1 min-w-[200px] grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[10px] text-muted mb-0.5">اسم المقتنى / الأداة</label>
                        <input
                          type="text"
                          value={p.name}
                          onChange={(ev) =>
                            setProps((prev) =>
                              prev.map((item) =>
                                item._id === p._id ? { ...item, name: ev.target.value } : item,
                              ),
                            )
                          }
                          className="w-full px-2.5 py-1.5 text-xs bg-paper border border-line rounded text-ink font-semibold focus:outline-none focus:border-accent"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] text-muted mb-0.5">الوصف المختصر</label>
                        <input
                          type="text"
                          value={p.canonicalDescAr || ""}
                          onChange={(ev) =>
                            setProps((prev) =>
                              prev.map((item) =>
                                item._id === p._id
                                  ? { ...item, canonicalDescAr: ev.target.value }
                                  : item,
                              ),
                            )
                          }
                          className="w-full px-2.5 py-1.5 text-xs bg-paper border border-line rounded text-ink focus:outline-none focus:border-accent"
                        />
                      </div>
                    </div>
                    <button
                      type="button"
                      aria-label={`حذف ${p.name}`}
                      onClick={() => setProps((prev) => prev.filter((item) => item._id !== p._id))}
                      className="p-1.5 mt-4 text-muted hover:text-red-700 dark:hover:text-red-400 rounded hover:bg-subtle cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))
            )
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-t border-line bg-sheet">
          <div className="flex flex-wrap items-center gap-4 text-xs text-muted">
            <span className="tabular-nums">
              المحدد للإضافة: <strong className="text-ink">{totalSelected}</strong>
            </span>
            {totalFacts > 0 && (
              <label className="inline-flex items-center gap-1.5 cursor-pointer text-ink">
                <input
                  type="checkbox"
                  checked={includeFacts}
                  onChange={(e) => setIncludeFacts(e.target.checked)}
                  className="accent-accent cursor-pointer"
                />
                <span>تضمين {totalFacts} حقيقة عالم</span>
              </label>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 text-xs border border-line-strong text-ink rounded-md hover:bg-subtle cursor-pointer"
            >
              إلغاء
            </button>
            <button
              type="button"
              disabled={totalSelected === 0}
              onClick={handleConfirm}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold bg-accent text-white dark:text-slate-950 rounded-md hover:bg-accent-hover disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              <Check className="w-3.5 h-3.5" />
              <span>اعتماد المحدد وإضافته للموسوعة</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
