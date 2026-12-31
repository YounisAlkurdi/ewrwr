import { AlertTriangle, Loader2, Maximize2, Sparkles, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import type {
  CharacterEntityType,
  CharacterEntry,
  CharacterGender,
  StudioProject,
} from "../../types/studio";
import {
  detectSimilarCharacters,
  detectSimilarOutfits,
  isLikelyArabicCharacterName,
  purgeBogusCharactersFromProject,
  repairProjectCharactersAndOutfits,
} from "../../lib/bibleContext";
import {
  defaultExclusionsForEntityType,
  defaultOutfitForCharacter,
  defaultVisualForEntityType,
  inferCharacterGender,
  inferEntityType,
} from "../../lib/bibleExtractor";
import { compileCharacterSheetPrompt } from "../../lib/chapterAutoBinder";
import { resolveGuardrails } from "../../lib/contentGuardrails";
import { notifyServerRevision, patchProjectEntity } from "../../lib/storeSync";
import { SafeImage } from "../SafeImage";

interface BibleCharactersSectionProps {
  project: StudioProject;
  onUpdateProject: (updater: (prev: StudioProject) => StudioProject) => void;
  onNotify: (msg: string, isError?: boolean) => void;
  onZoomSheet: (sheet: { url: string; title: string }) => void;
}

export function BibleCharactersSection({
  project,
  onUpdateProject,
  onNotify,
  onZoomSheet,
}: BibleCharactersSectionProps) {
  const [generatingCharId, setGeneratingCharId] = useState<string | null>(null);
  const [removingBgId, setRemovingBgId] = useState<string | null>(null);
  const [charRoleFilter, setCharRoleFilter] = useState<"all" | "main" | "supporting" | "creature">("all");
  const [newCharName, setNewCharName] = useState("");
  const [newCharRole, setNewCharRole] = useState("شخصية رئيسية");
  const [newCharGender, setNewCharGender] = useState<CharacterGender>("male");
  const [knowledgeDraftByChar, setKnowledgeDraftByChar] = useState<
    Record<string, { fact: string; chapter: string; hint: string }>
  >({});

  const classifyCharTier = (ch: CharacterEntry): "main" | "supporting" | "creature" => {
    const et = inferEntityType(
      ch.canonicalName,
      ch.role,
      ch.entityType,
      `${ch.visualFixed.ageLook} ${ch.visualFixed.build}`,
    );
    if (et !== "human") return "creature";
    if (/ثانوي|هامش|مهمش|مساعد|فرعي|عابر|ضيف|supporting|minor|side/i.test(ch.role || "")) {
      return "supporting";
    }
    return "main";
  };

  const resolveImageAdapter = () =>
    (project.selectedImageProviderId || "gemini-image") === "gemini-image"
      ? "gemini-image"
      : project.selectedImageProviderId === "cloudflare-ai"
        ? "cloudflare-ai"
        : project.selectedImageProviderId === "pollinations-free"
          ? "pollinations-free"
          : project.selectedImageProviderId === "custom-image"
            ? "openai-compatible"
            : "comfyui";

  const handleRemoveBg = async (ch: CharacterEntry) => {
    if (!ch.portraitUrl) return;
    setRemovingBgId(ch.id);
    try {
      const res = await fetch("/api/studio/remove-bg", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          imageUrl: ch.portraitUrl,
          tolerance: 34,
          projectId: project.id,
          characterId: ch.id,
        }),
      });
      const json = (await res.json()) as {
        imageUrl?: string;
        removedPercent?: number;
        storeRevision?: number;
        error?: string;
      };
      if (!res.ok || !json.imageUrl) {
        onNotify(json.error || "تعذّر إزالة الخلفية.", true);
        return;
      }
      notifyServerRevision(json.storeRevision);
      const nowIso = new Date().toISOString();
      onUpdateProject((prev) => ({
        ...prev,
        characters: prev.characters.map((c) =>
          c.id === ch.id ? { ...c, portraitUrl: json.imageUrl!, portraitUpdatedAt: nowIso } : c,
        ),
        updatedAt: nowIso.slice(0, 10),
      }));
      onNotify(`تم تحويل مرجع «${ch.canonicalName}» إلى PNG شفاف (أُزيل ${json.removedPercent ?? 0}% من الخلفية).`);
    } catch {
      onNotify("تعذّر الاتصال بخادم معالجة الصور.", true);
    } finally {
      setRemovingBgId(null);
    }
  };

  const handleAddCharacter = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCharName.trim()) return;
    const name = newCharName.trim();
    const role = newCharRole.trim() || "شخصية رئيسية";
    onUpdateProject((prev) => {
      const et = inferEntityType(name, role);
      const resolvedGender = et === "human" ? newCharGender : undefined;
      const generatedVisual = defaultVisualForEntityType(
        prev,
        et,
        name,
        role,
        prev.characters.length,
        resolvedGender,
      );
      const item: CharacterEntry = {
        id: `char-${Date.now()}`,
        canonicalName: name,
        aliases: [],
        entityType: et,
        gender: resolvedGender,
        role,
        externalGoal: "",
        internalNeed: "",
        flaw: "",
        voiceNotes: "",
        visualFixed: generatedVisual,
        exclusions: defaultExclusionsForEntityType(et),
        portraitUrl: null,
        referenceApproved: false,
        referenceVersion: "ref-v1.0",
        knowledgeMatrix: [],
        currentInjuries: "لا توجد إصابات",
        currentItems: "",
        lockedFields: ["canonicalName"],
      };
      const starterOutfit = defaultOutfitForCharacter(prev, item, 1, undefined, prev.outfits);
      item.primaryGarment = starterOutfit.garmentCategory;
      item.primaryColorHex = starterOutfit.primaryColorHex;
      void patchProjectEntity({
        projectId: prev.id,
        kind: "character",
        entityId: item.id,
        patch: item as unknown as Record<string, unknown>,
        upsert: true,
        keepalive: true,
      });
      void patchProjectEntity({
        projectId: prev.id,
        kind: "outfit",
        entityId: starterOutfit.id,
        patch: starterOutfit as unknown as Record<string, unknown>,
        upsert: true,
        keepalive: true,
      });
      return {
        ...prev,
        characters: [...prev.characters, item],
        outfits: [...prev.outfits, starterOutfit],
        updatedAt: new Date().toISOString().slice(0, 10),
      };
    });
    setNewCharName("");
    setNewCharRole("");
    onNotify("أُضيفت الشخصية الجديدة مع جنس واضح وزي ولون فريدين داخل الموسوعة.");
  };

  const handleUploadCharacterImage = (charId: string, file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result);
      const nowIso = new Date().toISOString();
      onUpdateProject((prev) => ({
        ...prev,
        characters: prev.characters.map((c) =>
          c.id === charId
            ? { ...c, portraitUrl: dataUrl, portraitUpdatedAt: nowIso, referenceApproved: false }
            : c,
        ),
      }));
      void patchProjectEntity({
        projectId: project.id,
        kind: "character",
        entityId: charId,
        patch: { portraitUrl: dataUrl, portraitUpdatedAt: nowIso, referenceApproved: false },
        keepalive: true,
      });
      onNotify("تم تحديث الصورة المرجعية للشخصية؛ راجعها قبل الاعتماد.");
    };
    reader.readAsDataURL(file);
  };

  const handleGenerateCharPortrait = async (
    char: CharacterEntry,
    layoutOverride?: "turnaround-4" | "turnaround-3-expr" | "expressions-sheet" | "portrait",
  ) => {
    setGeneratingCharId(char.id);
    try {
      const sheet = compileCharacterSheetPrompt(project, char, 1, layoutOverride);
      const res = await fetch("/api/providers/image-preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          adapter: resolveImageAdapter(),
          modelOverride: project.selectedImageModel || undefined,
          prompt: sheet.prompt,
          compactPrompt: sheet.compactPrompt,
          negativePrompt: sheet.negativePrompt,
          size: sheet.size,
          aspectRatio: sheet.aspectRatio,
          strictReferenceLock: false,
          guardrails: resolveGuardrails(project),
          persistTarget: {
            projectId: project.id,
            kind: "character-portrait",
            entityId: char.id,
            preserveApproved: true,
            sheetLayout: sheet.layout,
          },
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.imageUrl) {
        onNotify(json.error || "تعذّر توليد ورقة الشخصية المرجعية من مزود الصور — يمكنك رفعها يدويًا.", true);
        return;
      }
      notifyServerRevision(json.storeRevision);
      const nowIso = new Date().toISOString();
      const imageUrl = String(json.imageUrl);
      if (!json.persisted) {
        void patchProjectEntity({
          projectId: project.id,
          kind: "character",
          entityId: char.id,
          patch: {
            ...char,
            portraitUrl: imageUrl,
            portraitUpdatedAt: nowIso,
            sheetLayout: sheet.layout,
            referenceApproved: true,
          },
          upsert: true,
          keepalive: true,
        });
      }
      onUpdateProject((prev) => ({
        ...prev,
        characters: prev.characters.map((c) =>
          c.id === char.id
            ? {
                ...c,
                portraitUrl: imageUrl,
                portraitUpdatedAt: nowIso,
                sheetLayout: sheet.layout,
                referenceApproved: true,
              }
            : c,
        ),
      }));
      const layoutName =
        sheet.layout === "turnaround-4"
          ? "ورقة 4 زوايا كاملة"
          : sheet.layout === "turnaround-3-expr"
            ? "ورقة 3 زوايا + 3 تعابير"
            : sheet.layout === "expressions-sheet"
              ? "ورقة تعابير الوجه (6 مشاعر)"
              : "البورتريه المرجعي";
      onNotify(`تم توليد واعتماد ${layoutName} لشخصية «${char.canonicalName}» لاستخدامها في كل الفصول.`);
    } catch {
      onNotify("تعذّر الاتصال بخادم الصور لتوليد ورقة الشخصية.", true);
    } finally {
      setGeneratingCharId(null);
    }
  };

  const handleGenerateExpressionsSheet = async (char: CharacterEntry) => {
    setGeneratingCharId(char.id);
    try {
      const sheet = compileCharacterSheetPrompt(project, char, 1, "expressions-sheet");
      const res = await fetch("/api/providers/image-preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          adapter: resolveImageAdapter(),
          modelOverride: project.selectedImageModel || undefined,
          prompt: sheet.prompt,
          compactPrompt: sheet.compactPrompt,
          negativePrompt: sheet.negativePrompt,
          size: sheet.size,
          aspectRatio: sheet.aspectRatio,
          strictReferenceLock: false,
          guardrails: resolveGuardrails(project),
          persistTarget: {
            projectId: project.id,
            kind: "character-expressions",
            entityId: char.id,
            preserveApproved: true,
            sheetLayout: "expressions-sheet",
          },
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.imageUrl) {
        onNotify(json.error || "تعذّر توليد ورقة تعابير الوجه المستقلة.", true);
        return;
      }
      notifyServerRevision(json.storeRevision);
      const nowIso = new Date().toISOString();
      const imageUrl = String(json.imageUrl);
      if (!json.persisted) {
        void patchProjectEntity({
          projectId: project.id,
          kind: "character",
          entityId: char.id,
          patch: {
            ...char,
            expressionsSheetUrl: imageUrl,
            expressionsSheetUpdatedAt: nowIso,
          },
          upsert: true,
          keepalive: true,
        });
      }
      onUpdateProject((prev) => ({
        ...prev,
        characters: prev.characters.map((c) =>
          c.id === char.id
            ? {
                ...c,
                expressionsSheetUrl: imageUrl,
                expressionsSheetUpdatedAt: nowIso,
              }
            : c,
        ),
      }));
      onNotify(`تم حفظ ورقة تعابير الوجه (6 مشاعر) لشخصية «${char.canonicalName}» بجانب ورقة الزوايا الأربع.`);
    } catch {
      onNotify("تعذّر الاتصال بخادم الصور لتوليد ورقة التعابير.", true);
    } finally {
      setGeneratingCharId(null);
    }
  };

  const handleGenerateAllMissingSheets = async () => {
    const missing = project.characters.filter((c) => !c.portraitUrl);
    if (missing.length === 0) {
      onNotify("جميع الشخصيات والمخلوقات لديها أوراق مرجعية جاهزة بالفعل.");
      return;
    }
    let success = 0;
    for (const ch of missing) {
      setGeneratingCharId(ch.id);
      try {
        const sheet = compileCharacterSheetPrompt(project, ch, 1, ch.sheetLayout || "turnaround-4");
        const res = await fetch("/api/providers/image-preview", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            adapter: resolveImageAdapter(),
            modelOverride: project.selectedImageModel || undefined,
            prompt: sheet.prompt,
            compactPrompt: sheet.compactPrompt,
            negativePrompt: sheet.negativePrompt,
            size: sheet.size,
            aspectRatio: sheet.aspectRatio,
            strictReferenceLock: false,
            guardrails: resolveGuardrails(project),
            persistTarget: {
              projectId: project.id,
              kind: "character-portrait",
              entityId: ch.id,
              preserveApproved: true,
              sheetLayout: sheet.layout,
            },
          }),
        });
        const json = await res.json();
        if (res.ok && json.imageUrl) {
          notifyServerRevision(json.storeRevision);
          const nowIso = new Date().toISOString();
          const imageUrl = String(json.imageUrl);
          if (!json.persisted) {
            void patchProjectEntity({
              projectId: project.id,
              kind: "character",
              entityId: ch.id,
              patch: {
                ...ch,
                portraitUrl: imageUrl,
                portraitUpdatedAt: nowIso,
                sheetLayout: sheet.layout,
                referenceApproved: true,
              },
              upsert: true,
              keepalive: true,
            });
          }
          onUpdateProject((prev) => ({
            ...prev,
            characters: prev.characters.map((c) =>
              c.id === ch.id
                ? {
                    ...c,
                    portraitUrl: imageUrl,
                    portraitUpdatedAt: nowIso,
                    sheetLayout: sheet.layout,
                    referenceApproved: true,
                  }
                : c,
            ),
          }));
          success += 1;
        }
      } catch {
        // continue to next missing character
      }
    }
    setGeneratingCharId(null);
    onNotify(
      success > 0
        ? `تم توليد ${success} من أصل ${missing.length} أوراق مرجعية ناقصة بنجاح.`
        : "تعذّر توليد الأوراق المرجعية — تحقّق من جاهزية مزود الصور.",
      success === 0,
    );
  };

  const handleAddKnowledgeRule = (charId: string) => {
    const draft = knowledgeDraftByChar[charId];
    if (!draft?.fact.trim()) return;
    const chNum = draft.chapter.trim() === "" ? null : Math.max(1, Number(draft.chapter));
    onUpdateProject((prev) => ({
      ...prev,
      characters: prev.characters.map((c) =>
        c.id === charId
          ? {
              ...c,
              knowledgeMatrix: [
                ...c.knowledgeMatrix,
                {
                  id: `kr-${Date.now()}`,
                  secretOrFact: draft.fact.trim(),
                  knownFromChapter: chNum,
                  forbiddenPhraseHint: draft.hint.trim() || undefined,
                },
              ],
            }
          : c,
      ),
    }));
    setKnowledgeDraftByChar((prev) => ({
      ...prev,
      [charId]: { fact: "", chapter: "", hint: "" },
    }));
    onNotify("أُضيفت قاعدة معرفة للشخصية لتفعيل فحص عدم التسرّب.");
  };

  const bogusChars = project.characters.filter(
    (c) =>
      inferEntityType(c.canonicalName, c.role, c.entityType) === "human" &&
      !(c.portraitUrl && c.referenceApproved) &&
      !isLikelyArabicCharacterName(c.canonicalName),
  );
  const sameFaceWarnings = detectSimilarCharacters(project.characters);
  const similarOutfitWarnings = detectSimilarOutfits(project.characters, project.outfits, 1);

  const handleFullSanitizeAndRepair = () => {
    let summary = "";
    onUpdateProject((prev) => {
      const purged = purgeBogusCharactersFromProject(prev);
      const rep = repairProjectCharactersAndOutfits(purged.project);
      summary = [
        purged.removedCount > 0 ? `أُزيل ${purged.removedCount} اسم دخيل غير صالح` : "",
        rep.facesDiversified ? `فُرّقت ملامح ${rep.facesDiversified} شخصية` : "",
        rep.outfitsDiversified ? `نُوّعت ${rep.outfitsDiversified} أزياء` : "",
        rep.gendersAssigned ? `صُحّح جنس ${rep.gendersAssigned}` : "",
        rep.duplicateOutfitsRemoved ? `حُذف ${rep.duplicateOutfitsRemoved} زي مكرر` : "",
      ]
        .filter(Boolean)
        .join(" · ");
      return rep.project;
    });
    onNotify(summary || "تم تنظيف الأسماء الدخيلة وحل تشابه الوجوه والأزياء.");
  };

  const counts = {
    all: project.characters.length,
    main: project.characters.filter((c) => classifyCharTier(c) === "main").length,
    supporting: project.characters.filter((c) => classifyCharTier(c) === "supporting").length,
    creature: project.characters.filter((c) => classifyCharTier(c) === "creature").length,
  };
  const filterItems = [
    { id: "all" as const, label: `الكل (${counts.all})` },
    { id: "main" as const, label: `رئيسية (${counts.main})` },
    { id: "supporting" as const, label: `ثانوية ومهمّشة (${counts.supporting})` },
    { id: "creature" as const, label: `مخلوقات (${counts.creature})` },
  ];
  const visibleChars = project.characters.filter(
    (c) => charRoleFilter === "all" || classifyCharTier(c) === charRoleFilter,
  );

  return (
    <div className="space-y-6">
      <form
        onSubmit={handleAddCharacter}
        className="bg-sheet border border-line rounded-xl p-5 flex flex-wrap items-end gap-3"
      >
        <div className="flex-1 min-w-[200px]">
          <label className="block text-xs font-medium text-muted mb-1">اسم الشخصية الثابت</label>
          <input
            type="text"
            value={newCharName}
            onChange={(e) => setNewCharName(e.target.value)}
            placeholder="مثال: أمين القبة ناصر"
            className="w-full px-3 py-2 text-sm bg-paper border border-line rounded-md text-ink"
          />
        </div>
        <div className="flex-1 min-w-[200px]">
          <label className="block text-xs font-medium text-muted mb-1">الدور / الفئة</label>
          <div className="flex gap-2">
            <select
              aria-label="فئة الشخصية"
              value={
                /هامش|مهمش/.test(newCharRole)
                  ? "شخصية هامشية / مهمّشة"
                  : /ثانوي|فرعي/.test(newCharRole)
                    ? "شخصية ثانوية"
                    : /مخلوق|تنين|وحش/.test(newCharRole)
                      ? "مخلوق / كيان"
                      : "شخصية رئيسية"
              }
              onChange={(e) => setNewCharRole(e.target.value)}
              className="px-2.5 py-2 text-xs bg-paper border border-line rounded-md text-ink shrink-0"
            >
              <option value="شخصية رئيسية">رئيسية</option>
              <option value="شخصية ثانوية">ثانوية</option>
              <option value="شخصية هامشية / مهمّشة">هامشية / مهمّشة</option>
              <option value="مخلوق / كيان">مخلوق / كيان</option>
            </select>
            <input
              type="text"
              value={newCharRole}
              onChange={(e) => setNewCharRole(e.target.value)}
              placeholder="وصف الدور (مثال: حارس السجل)"
              className="flex-1 min-w-0 px-3 py-2 text-sm bg-paper border border-line rounded-md text-ink"
            />
          </div>
        </div>
        <div className="min-w-[110px]">
          <label className="block text-xs font-medium text-muted mb-1">الجنس</label>
          <select
            aria-label="جنس الشخصية"
            value={newCharGender}
            onChange={(e) => setNewCharGender(e.target.value as CharacterGender)}
            className="w-full px-2.5 py-2 text-xs bg-paper border border-line rounded-md text-ink"
          >
            <option value="male">ذكر</option>
            <option value="female">أنثى</option>
          </select>
        </div>
        <button
          type="submit"
          className="flex items-center gap-1.5 px-4 py-2 text-sm font-medium bg-accent text-white dark:text-slate-950 rounded-md hover:bg-accent-hover cursor-pointer whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          <span>إضافة شخصية</span>
        </button>
        {project.characters.some((c) => !c.portraitUrl) && (
          <button
            type="button"
            disabled={generatingCharId !== null}
            onClick={() => void handleGenerateAllMissingSheets()}
            className="flex items-center gap-1.5 px-4 py-2 text-sm font-medium border border-line-strong text-ink bg-paper rounded-md hover:bg-subtle disabled:opacity-50 cursor-pointer whitespace-nowrap"
          >
            {generatingCharId !== null ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Sparkles className="w-4 h-4 text-accent" />
            )}
            <span className="tabular-nums">
              توليد كل الأوراق الناقصة ({project.characters.filter((c) => !c.portraitUrl).length})
            </span>
          </button>
        )}
      </form>

      <div className="bg-sheet border border-accent/35 rounded-xl px-4 py-3 text-xs text-muted leading-relaxed">
        <strong className="text-ink">متى تضع الشخصية المهمّشة هنا ومتى تضعها في البيئة؟</strong>{" "}
        الشخصيات الثانوية أو المهمّشة <strong className="text-ink">ذات الاسم أو الحوار المتكرر</strong> (حارس بوابة مسمّى، تاجر معلومات، منافس فرعي) توضع هنا بفئة <strong className="text-accent">«ثانوية ومهمّشة»</strong> لحفظ ملامحها وأزيائها. أما <strong className="text-ink">المارة والحشود بدون اسم</strong> (رواد سوق، جنود دورية، زبائن حانة، باحثون عابرون) فتُضبط في تبويب <strong className="text-ink">«المواقع والبيئات»</strong> لترتبط بالمكان بدون استنساخ أو هدر أوراق شخصيات.
      </div>

      {(bogusChars.length > 0 || sameFaceWarnings.length > 0 || similarOutfitWarnings.length > 0) && (
        <div className="space-y-2.5">
          {bogusChars.length > 0 && (
            <div className="bg-red-50/75 dark:bg-red-950/30 border border-red-400/60 rounded-xl px-4 py-3 space-y-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 font-semibold text-red-800 dark:text-red-300">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>رُصدت رموز/أفعال غير صالحة كشخصيات ({bogusChars.length}):</span>
                </div>
                <button
                  type="button"
                  onClick={handleFullSanitizeAndRepair}
                  className="px-3 py-1 rounded-md bg-red-600 text-white font-medium hover:bg-red-700 cursor-pointer"
                >
                  تنظيف الأسماء الدخيلة وحل التشابه الآن
                </button>
              </div>
              <p className="text-red-900/90 dark:text-red-200/90">
                مثل: {bogusChars.slice(0, 6).map((c) => `«${c.canonicalName}»`).join("، ")} — لا تنتمي لقائمة الشخصيات وسيتم إخفاؤها ومنع عودتها.
              </p>
            </div>
          )}
          {sameFaceWarnings.length > 0 && (
            <div className="bg-amber-50/70 dark:bg-amber-950/25 border border-amber-400/50 rounded-xl px-4 py-3 space-y-1.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 font-semibold text-amber-800 dark:text-amber-300">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>تنبيه تشابه ملامح الشخصيات (Same-Face):</span>
                </div>
                <button
                  type="button"
                  onClick={handleFullSanitizeAndRepair}
                  className="px-3 py-1 rounded-md bg-accent text-white dark:text-slate-950 font-medium cursor-pointer"
                >
                  تنويع الملامح والأزياء تلقائيًا
                </button>
              </div>
              {sameFaceWarnings.map((w) => (
                <p key={`${w.charAId}-${w.charBId}`} className="text-amber-900/90 dark:text-amber-200/90 leading-relaxed">
                  <strong>{w.charAName}</strong> و<strong>{w.charBName}</strong> تشتركان في ({w.sharedTraits.join("، ")}). {w.suggestionAr}
                </p>
              ))}
            </div>
          )}
          {similarOutfitWarnings.length > 0 && (
            <div className="bg-amber-50/70 dark:bg-amber-950/25 border border-amber-500/50 rounded-xl px-4 py-3 space-y-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 font-semibold text-amber-800 dark:text-amber-300">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>تنبيه تشابه ملابس الشخصيات ({similarOutfitWarnings.length}):</span>
                </div>
                <button
                  type="button"
                  onClick={handleFullSanitizeAndRepair}
                  className="px-3 py-1 rounded-md bg-accent text-white dark:text-slate-950 font-medium cursor-pointer"
                >
                  تنويع الملابس وتصحيح الجنس تلقائيًا
                </button>
              </div>
              {similarOutfitWarnings.map((w) => (
                <p key={`out-${w.charAId}-${w.charBId}`} className="text-amber-900/90 dark:text-amber-200/90 leading-relaxed">
                  <strong>{w.charAName}</strong> و<strong>{w.charBName}</strong>: {w.sharedTraits.join("، ")}. {w.suggestionAr}
                </p>
              ))}
            </div>
          )}
        </div>
      )}

      {project.characters.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5 p-1 bg-subtle rounded-lg text-xs">
            {filterItems.map((fi) => (
              <button
                key={fi.id}
                type="button"
                onClick={() => setCharRoleFilter(fi.id)}
                className={`px-3 py-1.5 rounded-md font-medium cursor-pointer transition-colors tabular-nums ${
                  charRoleFilter === fi.id
                    ? "bg-sheet text-ink shadow-sm"
                    : "text-muted hover:text-ink"
                }`}
              >
                {fi.label}
              </button>
            ))}
          </div>
          <p className="text-[11px] text-muted">
            تُولَّد أوراق الشخصيات على خلفية بيضاء نظيفة جاهزة للشفافية (PNG) وبـ 4 زوايا فريدة بدون تكرار.
          </p>
        </div>
      )}

      {project.characters.length === 0 ? (
        <p className="text-sm text-muted text-center py-10 bg-sheet border border-line rounded-xl">
          لا توجد شخصيات بعد.
        </p>
      ) : visibleChars.length === 0 ? (
        <p className="text-sm text-muted text-center py-10 bg-sheet border border-line rounded-xl">
          لا توجد شخصيات في هذه الفئة حالياً — أضف شخصية ثانوية/هامشية من النموذج أعلاه أو بدّل الفئة من بطاقة أي شخصية.
        </p>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {visibleChars.map((ch) => {
            const activeLayout = ch.sheetLayout || "turnaround-4";
            const isMultiAngle = activeLayout !== "portrait";
            const panelAppearances = project.chapters.reduce(
              (acc, chap) => acc + chap.panels.filter((p) => p.characterIds.includes(ch.id)).length,
              0,
            );
            const charTier = classifyCharTier(ch);
            const activeEntityType = inferEntityType(
              ch.canonicalName,
              ch.role,
              ch.entityType,
              `${ch.visualFixed.ageLook} ${ch.visualFixed.build}`,
            );
            const entityLabelAr =
              activeEntityType === "dragon"
                ? "تنين غير بشري"
                : activeEntityType === "creature"
                  ? "وحش / مخلوق"
                  : activeEntityType === "spirit"
                    ? "طيف / همس مظلم"
                    : charTier === "supporting"
                      ? "شخصية ثانوية / مهمّشة"
                      : "شخصية رئيسية";
            return (
              <article
                key={ch.id}
                className="bg-sheet border border-line rounded-xl overflow-hidden flex flex-col"
              >
                <div className="border-b border-line">
                  <div
                    className={`w-full relative overflow-hidden border-b border-line bg-[repeating-conic-gradient(#f1f5f9_0%_25%,#ffffff_0%_50%)] dark:bg-[repeating-conic-gradient(#1e293b_0%_25%,#0f172a_0%_50%)] [background-size:16px_16px] ${
                      isMultiAngle ? "aspect-[16/9]" : "aspect-[3/4] max-h-80"
                    }`}
                  >
                    <SafeImage
                      src={ch.portraitUrl}
                      alt={`الورقة المرجعية لـ ${ch.canonicalName}`}
                      className="w-full h-full object-contain object-center"
                      fallbackTitle={isMultiAngle ? "ورقة زوايا غير مولّدة بعد" : "مرجع غير مرفوع"}
                      fallbackSubtitle={
                        activeLayout === "turnaround-4"
                          ? "4 زوايا فريدة بدون تكرار (أمامي · 3/4 · جانبي · خلفي) · خلفية بيضاء نظيفة"
                          : activeLayout === "turnaround-3-expr"
                            ? "3 زوايا مختلفة + 3 تعابير وجه · خلفية بيضاء نظيفة"
                            : activeLayout === "expressions-sheet"
                              ? "6 تعابير وجه متسقة (3×2) لنفس الشخصية · خلفية بيضاء نظيفة"
                              : "بورتريه معزول على خلفية بيضاء نظيفة"
                      }
                    />
                    {ch.portraitUrl && (
                      <button
                        type="button"
                        onClick={() => onZoomSheet({ url: ch.portraitUrl!, title: `ورقة تصميم ${ch.canonicalName}` })}
                        title="عرض الورقة بالحجم الكامل"
                        className="absolute bottom-2 left-2 inline-flex items-center gap-1 px-2 py-1 text-[10px] font-medium bg-slate-900/80 text-white border border-white/20 rounded hover:bg-slate-900 cursor-pointer"
                      >
                        <Maximize2 className="w-3 h-3" />
                        <span>تكبير الزوايا</span>
                      </button>
                    )}
                    {ch.portraitUrl && (
                      <span className="absolute top-2 right-2 px-2 py-0.5 text-[10px] font-medium bg-slate-900/85 text-white border border-white/15 rounded">
                        {activeLayout === "turnaround-4" ? (
                          <>
                            4 زوايا: <span dir="ltr" className="inline-block">0° · 45° · 90° · 180°</span>
                          </>
                        ) : activeLayout === "turnaround-3-expr" ? (
                          "3 زوايا + 3 تعابير"
                        ) : activeLayout === "expressions-sheet" ? (
                          "ورقة 6 تعابير وجه"
                        ) : (
                          "مرجع مفرد"
                        )}
                      </span>
                    )}
                    <span
                      className={`absolute bottom-2 right-2 px-2 py-0.5 text-[10px] font-medium rounded border tabular-nums ${
                        panelAppearances === 0
                          ? "bg-amber-50/95 text-amber-800 border-amber-300 dark:bg-amber-950/85 dark:text-amber-200 dark:border-amber-700"
                          : "bg-white/90 text-slate-800 border-slate-200 dark:bg-slate-900/85 dark:text-slate-100 dark:border-slate-700"
                      }`}
                    >
                      {panelAppearances === 0 ? "بلا ظهور بعد" : `${panelAppearances} ظهور في اللوحات`}
                    </span>
                  </div>
                  <div className="p-5 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h2 className="font-display text-2xl font-bold text-ink">{ch.canonicalName}</h2>
                        <p className="text-xs text-muted mt-0.5 flex flex-wrap items-center gap-1.5">
                          <span>{ch.role}</span>
                          <span aria-hidden="true">·</span>
                          <span className={activeEntityType !== "human" ? "text-accent font-medium" : ""}>
                            {entityLabelAr}
                          </span>
                          {activeEntityType === "human" && (
                            <>
                              <span aria-hidden="true">·</span>
                              <select
                                aria-label={`تغيير جنس ${ch.canonicalName}`}
                                value={inferCharacterGender(ch.canonicalName, ch.role, ch.gender)}
                                onChange={(e) => {
                                  const nextGender = e.target.value as CharacterGender;
                                  onUpdateProject((prev) => ({
                                    ...prev,
                                    characters: prev.characters.map((c, cIdx) => {
                                      if (c.id !== ch.id) return c;
                                      const adjusted = defaultVisualForEntityType(
                                        prev,
                                        "human",
                                        c.canonicalName,
                                        c.role,
                                        cIdx,
                                        nextGender,
                                      );
                                      return {
                                        ...c,
                                        gender: nextGender,
                                        visualFixed: {
                                          ...c.visualFixed,
                                          ageLook: adjusted.ageLook,
                                          build: adjusted.build,
                                        },
                                      };
                                    }),
                                  }));
                                  onNotify(`تم ضبط جنس «${ch.canonicalName}» إلى ${nextGender === "female" ? "أنثى" : "ذكر"} وتحديث البنية التشريحية.`);
                                }}
                                className="px-1.5 py-0.5 text-[11px] bg-paper border border-line rounded text-ink cursor-pointer"
                              >
                                <option value="male">ذكر</option>
                                <option value="female">أنثى</option>
                              </select>
                            </>
                          )}
                          {ch.primaryColorHex && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span
                                className="inline-block w-2.5 h-2.5 rounded-full border border-white/25"
                                style={{ backgroundColor: ch.primaryColorHex }}
                                title={`اللون المهيمن: ${ch.primaryColorHex}`}
                              />
                            </>
                          )}
                          <span aria-hidden="true">·</span>
                          <span className="font-mono-tabular">{ch.referenceVersion}</span>
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateProject((prev) => ({
                              ...prev,
                              characters: prev.characters.map((c) =>
                                c.id === ch.id
                                  ? { ...c, referenceApproved: !c.referenceApproved }
                                  : c,
                              ),
                            }))
                          }
                          className={`text-xs font-medium px-2.5 py-1 rounded border cursor-pointer whitespace-nowrap ${
                            ch.referenceApproved
                              ? "border-emerald-700/30 text-emerald-700 dark:text-emerald-400"
                              : "border-amber-700/30 text-amber-700 dark:text-amber-400"
                          }`}
                        >
                          {ch.referenceApproved ? "مرجع معتمد" : "قيد المراجعة"}
                        </button>
                        <button
                          type="button"
                          aria-label="حذف الشخصية"
                          onClick={() => {
                            onUpdateProject((prev) => ({
                              ...prev,
                              characters: prev.characters.filter((c) => c.id !== ch.id),
                              outfits: prev.outfits.filter((o) => o.characterId !== ch.id),
                            }));
                            onNotify(`حُذفت الشخصية «${ch.canonicalName}».`);
                          }}
                          className="p-1.5 text-muted hover:text-red-700 dark:hover:text-red-400 rounded hover:bg-subtle cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="text-xs space-y-2 text-ink leading-relaxed">
                      <label className="block">
                        <span className="text-muted">الهدف الخارجي</span>
                        <input
                          type="text"
                          value={ch.externalGoal}
                          onChange={(e) =>
                            onUpdateProject((prev) => ({
                              ...prev,
                              characters: prev.characters.map((c) =>
                                c.id === ch.id ? { ...c, externalGoal: e.target.value } : c,
                              ),
                            }))
                          }
                          className="w-full mt-0.5 px-2 py-1 bg-paper border border-line rounded text-ink"
                        />
                      </label>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <label className="block">
                          <span className="text-muted">الإصابات / الحالة</span>
                          <input
                            type="text"
                            value={ch.currentInjuries}
                            onChange={(e) =>
                              onUpdateProject((prev) => ({
                                ...prev,
                                characters: prev.characters.map((c) =>
                                  c.id === ch.id ? { ...c, currentInjuries: e.target.value } : c,
                                ),
                              }))
                            }
                            className="w-full mt-0.5 px-2 py-1 bg-paper border border-line rounded text-ink"
                          />
                        </label>
                        <label className="block">
                          <span className="text-muted">المقتنيات</span>
                          <input
                            type="text"
                            value={ch.currentItems}
                            onChange={(e) =>
                              onUpdateProject((prev) => ({
                                ...prev,
                                characters: prev.characters.map((c) =>
                                  c.id === ch.id ? { ...c, currentItems: e.target.value } : c,
                                ),
                              }))
                            }
                            className="w-full mt-0.5 px-2 py-1 bg-paper border border-line rounded text-ink"
                          />
                        </label>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <select
                        aria-label="نوع الكيان"
                        value={activeEntityType}
                        onChange={(e) => {
                          const nextType = e.target.value as CharacterEntityType;
                          const nextVisual = defaultVisualForEntityType(
                            project,
                            nextType,
                            ch.canonicalName,
                            ch.role,
                          );
                          const nextExcl = defaultExclusionsForEntityType(nextType);
                          onUpdateProject((prev) => ({
                            ...prev,
                            characters: prev.characters.map((c) =>
                              c.id === ch.id
                                ? {
                                    ...c,
                                    entityType: nextType,
                                    visualFixed: nextVisual,
                                    exclusions: nextExcl,
                                    portraitUrl: nextType !== activeEntityType ? null : c.portraitUrl,
                                  }
                                : c,
                            ),
                          }));
                          onNotify(
                            `تم ضبط «${ch.canonicalName}» كـ ${
                              nextType === "dragon"
                                ? "تنين غير بشري"
                                : nextType === "creature"
                                  ? "مخلوق / وحش"
                                  : nextType === "spirit"
                                    ? "طيف / همس مظلم"
                                    : "شخصية بشرية"
                            } مع تحديث التشريح والمحظورات تلقائيًا.`,
                          );
                        }}
                        className="px-2 py-1 text-[11px] bg-paper border border-line-strong rounded text-ink"
                      >
                        <option value="human">النوع: إنسان</option>
                        <option value="dragon">النوع: تنين (غير بشري)</option>
                        <option value="creature">النوع: وحش / مخلوق</option>
                        <option value="spirit">النوع: طيف / همس مظلم</option>
                      </select>
                      <select
                        aria-label="نمط ورقة الشخصية"
                        value={activeLayout}
                        onChange={(e) => {
                          const nextLayout = e.target.value as "turnaround-4" | "turnaround-3-expr" | "expressions-sheet" | "portrait";
                          onUpdateProject((prev) => ({
                            ...prev,
                            characters: prev.characters.map((c) =>
                              c.id === ch.id ? { ...c, sheetLayout: nextLayout } : c,
                            ),
                          }));
                        }}
                        className="px-2 py-1 text-[11px] bg-paper border border-line-strong rounded text-ink"
                      >
                        <option value="turnaround-4">4 زوايا (أمامي/3-4/جانبي/خلفي)</option>
                        <option value="turnaround-3-expr">3 زوايا + 3 تعابير وجه</option>
                        <option value="expressions-sheet">ورقة تعابير وجه مستقلة (6 مشاعر)</option>
                        <option value="portrait">بورتريه مفرد (3/4)</option>
                      </select>
                      <button
                        type="button"
                        disabled={generatingCharId !== null}
                        onClick={() => void handleGenerateCharPortrait(ch, activeLayout)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-accent text-white dark:text-slate-950 rounded hover:bg-accent-hover disabled:opacity-50 cursor-pointer"
                      >
                        {generatingCharId === ch.id ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Sparkles className="w-3 h-3" />
                        )}
                        <span>
                          {ch.portraitUrl ? "إعادة توليد الورقة" : "توليد ورقة متعددة الزوايا"}
                        </span>
                      </button>
                      {ch.portraitUrl && (
                        <button
                          type="button"
                          disabled={removingBgId !== null}
                          onClick={() => void handleRemoveBg(ch)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium border border-line-strong text-ink bg-paper rounded hover:bg-subtle disabled:opacity-50 cursor-pointer"
                          title="إزالة الخلفية محلياً وتحويلها إلى PNG شفاف بدون استهلاك حصة AI"
                        >
                          {removingBgId === ch.id ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Sparkles className="w-3 h-3 text-emerald-600" />
                          )}
                          <span>إزالة الخلفية (شفاف)</span>
                        </button>
                      )}
                      <label className="inline-block text-[11px] font-medium text-accent hover:underline cursor-pointer mr-1">
                        رفع ورقة جاهزة
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            if (file) handleUploadCharacterImage(ch.id, file);
                          }}
                        />
                      </label>
                    </div>

                    <div className="pt-2.5 mt-2 border-t border-line flex items-center justify-between gap-2.5">
                      <div className="flex items-center gap-2.5 min-w-0">
                        {ch.expressionsSheetUrl ? (
                          <button
                            type="button"
                            onClick={() =>
                              onZoomSheet({
                                url: ch.expressionsSheetUrl!,
                                title: `ورقة تعابير الوجه (6 مشاعر) — ${ch.canonicalName}`,
                              })
                            }
                            className="w-16 h-10 rounded border border-line bg-white overflow-hidden shrink-0 cursor-pointer hover:opacity-90"
                            title="تكبير ورقة تعابير الوجه"
                          >
                            <SafeImage
                              src={ch.expressionsSheetUrl}
                              alt={`تعابير وجه ${ch.canonicalName}`}
                              className="w-full h-full object-cover"
                              fallbackTitle="6 مشاعر"
                            />
                          </button>
                        ) : null}
                        <div className="min-w-0">
                          <p className="text-[11px] font-semibold text-ink truncate">
                            ورقة تعابير الوجه (6 مشاعر)
                          </p>
                          <p className="text-[10px] text-muted leading-snug">
                            {ch.expressionsSheetUrl
                              ? "محفوظة كمرجع إضافي مستقل دون استبدال ورقة الـ 4 زوايا."
                              : "تتولّد تلقائياً بعد المسودة للشخصيات الأساسية أو العاطفية فقط لتوفير الحصّة."}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={generatingCharId !== null}
                        onClick={() => void handleGenerateExpressionsSheet(ch)}
                        className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium border border-line-strong bg-paper text-ink rounded hover:bg-subtle disabled:opacity-50 cursor-pointer whitespace-nowrap"
                      >
                        {generatingCharId === ch.id ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Sparkles className="w-3 h-3 text-accent" />
                        )}
                        <span>{ch.expressionsSheetUrl ? "إعادة توليد التعابير" : "توليد 6 تعابير الآن"}</span>
                      </button>
                    </div>
                  </div>
                </div>

                <div className="p-5 space-y-4 flex-1">
                  <div className="space-y-2">
                    <p className="text-xs font-semibold text-ink">
                      المواصفات البصرية الثابتة (تُحقن حرفيًا في كل لوحة عبر أي نموذج)
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                      {(
                        activeEntityType !== "human"
                          ? ([
                              ["ageLook", "طبيعة الكيان وحجمه"],
                              ["build", "التشريح والأجنحة/الأطراف"],
                              ["faceAndEyes", "الرأس والأنياب والعينان"],
                              ["hair", "القرون والعرف (بلا شعر بشري)"],
                              ["marks", "الحراشف والصدوع المتوهجة"],
                              ["palette", "الألوان المميزة"],
                            ] as const)
                          : ([
                              ["ageLook", "العمر الظاهري"],
                              ["build", "البنية"],
                              ["faceAndEyes", "الوجه والعينان"],
                              ["hair", "الشعر"],
                              ["marks", "العلامات الفارقة"],
                              ["palette", "الألوان المميزة"],
                            ] as const)
                      ).map(([fieldKey, label]) => (
                        <label key={fieldKey} className="block">
                          <span className="text-muted">{label}</span>
                          <input
                            type="text"
                            value={ch.visualFixed[fieldKey]}
                            onChange={(e) =>
                              onUpdateProject((prev) => ({
                                ...prev,
                                characters: prev.characters.map((c) =>
                                  c.id === ch.id
                                    ? {
                                        ...c,
                                        visualFixed: {
                                          ...c.visualFixed,
                                          [fieldKey]: e.target.value,
                                        },
                                      }
                                    : c,
                                ),
                              }))
                            }
                            className="w-full mt-0.5 px-2 py-1 font-mono-tabular bg-paper border border-line rounded text-ink"
                          />
                        </label>
                      ))}
                    </div>
                    <label className="block text-[11px]">
                      <span className="text-muted">ممنوعات بصرية (مفصولة بفاصلة)</span>
                      <input
                        type="text"
                        value={ch.exclusions.join(", ")}
                        onChange={(e) =>
                          onUpdateProject((prev) => ({
                            ...prev,
                            characters: prev.characters.map((c) =>
                              c.id === ch.id
                                ? {
                                    ...c,
                                    exclusions: e.target.value
                                      .split(/[,،]/)
                                      .map((x) => x.trim())
                                      .filter(Boolean),
                                  }
                                : c,
                            ),
                          }))
                        }
                        className="w-full mt-0.5 px-2 py-1 font-mono-tabular bg-paper border border-line rounded text-red-700 dark:text-red-400"
                      />
                    </label>
                  </div>

                  <div className="pt-3 border-t border-line space-y-2.5">
                    <p className="text-xs font-semibold text-ink">
                      مصفوفة معرفة الشخصية (تمنع التسرّب قبل فصل الكشف)
                    </p>
                    {ch.knowledgeMatrix.length === 0 ? (
                      <p className="text-xs text-muted">لا توجد قيود معرفة مسجلة.</p>
                    ) : (
                      <div className="space-y-1.5">
                        {ch.knowledgeMatrix.map((k) => (
                          <div
                            key={k.id}
                            className="flex flex-wrap items-center justify-between gap-2 text-xs py-1.5 border-b border-line/60 last:border-0"
                          >
                            <span className="text-ink">{k.secretOrFact}</span>
                            <div className="flex items-center gap-2">
                              <span className="text-muted tabular-nums whitespace-nowrap">
                                {k.knownFromChapter === null
                                  ? "مجهول تمامًا"
                                  : `يُعرف من الفصل ${k.knownFromChapter}`}
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  onUpdateProject((prev) => ({
                                    ...prev,
                                    characters: prev.characters.map((c) =>
                                      c.id === ch.id
                                        ? {
                                            ...c,
                                            knowledgeMatrix: c.knowledgeMatrix.filter(
                                              (x) => x.id !== k.id,
                                            ),
                                          }
                                        : c,
                                    ),
                                  }))
                                }
                                aria-label="حذف القاعدة"
                                className="text-muted hover:text-red-700 cursor-pointer"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-1.5 pt-1">
                      <input
                        type="text"
                        placeholder="سر أو حقيقة..."
                        value={knowledgeDraftByChar[ch.id]?.fact || ""}
                        onChange={(e) =>
                          setKnowledgeDraftByChar((prev) => ({
                            ...prev,
                            [ch.id]: {
                              fact: e.target.value,
                              chapter: prev[ch.id]?.chapter || "",
                              hint: prev[ch.id]?.hint || "",
                            },
                          }))
                        }
                        className="sm:col-span-5 px-2 py-1 text-xs bg-paper border border-line rounded text-ink"
                      />
                      <input
                        type="number"
                        min={1}
                        placeholder="فصل الكشف"
                        value={knowledgeDraftByChar[ch.id]?.chapter || ""}
                        onChange={(e) =>
                          setKnowledgeDraftByChar((prev) => ({
                            ...prev,
                            [ch.id]: {
                              fact: prev[ch.id]?.fact || "",
                              chapter: e.target.value,
                              hint: prev[ch.id]?.hint || "",
                            },
                          }))
                        }
                        className="sm:col-span-2 px-2 py-1 text-xs bg-paper border border-line rounded text-ink tabular-nums"
                      />
                      <input
                        type="text"
                        placeholder="كلمة محظورة"
                        value={knowledgeDraftByChar[ch.id]?.hint || ""}
                        onChange={(e) =>
                          setKnowledgeDraftByChar((prev) => ({
                            ...prev,
                            [ch.id]: {
                              fact: prev[ch.id]?.fact || "",
                              chapter: prev[ch.id]?.chapter || "",
                              hint: e.target.value,
                            },
                          }))
                        }
                        className="sm:col-span-3 px-2 py-1 text-xs bg-paper border border-line rounded text-ink"
                      />
                      <button
                        type="button"
                        onClick={() => handleAddKnowledgeRule(ch.id)}
                        className="sm:col-span-2 px-2 py-1 text-xs font-medium border border-line-strong rounded hover:bg-subtle text-ink cursor-pointer"
                      >
                        إضافة
                      </button>
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
