import type React from "react";
import { normalizePlanScenesWithCausality, resolveChapterArcContext } from "../../lib/arcChapterCausality";
import {
  buildCharactersLlmContext,
  buildEnvironmentsLlmContext,
  buildOutfitsLlmContext,
} from "../../lib/bibleContext";
import {
  buildBibleSyncRunLog,
  extractBibleLocallyFromProject,
  mergeExtractedBible,
  syncProjectBible,
} from "../../lib/bibleExtractor";
import { resolveGuardrails } from "../../lib/contentGuardrails";
import {
  formatStructuredBeatsAsProse,
  normalizeStructuredDraftBeats,
  syncChapterLocationsAndPositionsFromDraft,
} from "../../lib/draftBeatNormalizer";
import { retrieveApprovedContext } from "../../lib/knowledgeRag";
import { patchProjectEntity } from "../../lib/storeSync";
import type {
  ChapterEntry,
  ChapterRevision,
  ContinuityIssue,
  ModelRun,
  StudioProject,
} from "../../types/studio";

export interface UseWorkspaceNarrativeActionsParams {
  project: StudioProject;
  chapter: ChapterEntry | undefined;
  activeRevision: ChapterRevision | undefined;
  prevChapter: ChapterEntry | undefined;
  prevRecap: string;
  allIssues: ContinuityIssue[];
  activeProviderId: string;
  activeTextModel: string;
  targetPanelCount: number;
  clientAbortRef: React.MutableRefObject<AbortController | null>;
  setStageTab: (tab: "script" | "storyboard") => void;
  setBusyAction: (action: string | null) => void;
  setActiveRunId: (id: string | null) => void;
  onUpdateProject: (updater: (prev: StudioProject) => StudioProject) => void;
  updateChapter: (updater: (ch: ChapterEntry) => ChapterEntry) => void;
  onAddRun: (run: ModelRun) => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

export function useWorkspaceNarrativeActions({
  project,
  chapter,
  activeRevision,
  prevChapter,
  prevRecap,
  allIssues,
  activeProviderId,
  activeTextModel,
  targetPanelCount,
  clientAbortRef,
  setStageTab,
  setBusyAction,
  setActiveRunId,
  onUpdateProject,
  updateChapter,
  onAddRun,
  onNotify,
}: UseWorkspaceNarrativeActionsParams) {
  const handleGeneratePlan = async () => {
    if (!chapter) return;
    const runId = `run-${Date.now()}`;
    const abort = new AbortController();
    clientAbortRef.current = abort;
    setActiveRunId(runId);
    setBusyAction("plan");
    const started = Date.now();
    const ragSnippets = project.enableRagForNarrative
      ? retrieveApprovedContext(
          project.knowledgeLibrary,
          `${project.discovery.primaryGenre} ${project.discovery.tone} ${chapter.title} ${chapter.plan.objective} ${project.discovery.worldTwist} cold open pacing cliffhanger`,
          6,
          "text",
        )
      : [];
    try {
      const arcCtx = resolveChapterArcContext(project, chapter);
      const res = await fetch("/api/studio/generate-chapter-plan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: abort.signal,
        body: JSON.stringify({
          providerId: activeProviderId,
          modelOverride: activeTextModel,
          runId,
          ragSnippets,
          enableRagForNarrative: Boolean(project.enableRagForNarrative),
          guardrails: resolveGuardrails(project),
          projectTitle: project.title,
          chapterNumber: chapter.number,
          chapterTitle: chapter.title,
          goalHint: chapter.plan.objective,
          arcContext: arcCtx,
          prevRecap,
          canonFacts: project.worldFacts.filter(
            (f) => f.status === "locked" || f.status === "approved",
          ),
          characters: buildCharactersLlmContext(project, chapter.number, "plan"),
          outfits: buildOutfitsLlmContext(project, chapter.number),
          environments: buildEnvironmentsLlmContext(project),
          avoids: project.discovery.avoids,
          targetPanelCount,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        onNotify(json.error || "فشل توليد خطة الفصل.", true);
        return;
      }
      const d = json.data || {};
      const nextPlan = {
        version: chapter.plan.version + 1,
        objective: d.objective || chapter.plan.objective,
        arcFunction: d.arcFunction || chapter.plan.arcFunction,
        closingHook: d.closingHook || chapter.plan.closingHook,
        allowedReveals:
          Array.isArray(d.allowedReveals) && d.allowedReveals.length > 0
            ? d.allowedReveals
            : chapter.plan.allowedReveals,
        continuityRequirements:
          Array.isArray(d.continuityRequirements) && d.continuityRequirements.length > 0
            ? d.continuityRequirements
            : chapter.plan.continuityRequirements,
        scenes:
          Array.isArray(d.scenes) && d.scenes.length > 0
            ? normalizePlanScenesWithCausality(d.scenes, arcCtx)
            : chapter.plan.scenes,
        approvalStatus: "pending" as const,
        updatedAt: new Date().toISOString(),
      };
      onUpdateProject((prev) => {
        const withPlan: StudioProject = {
          ...prev,
          chapters: prev.chapters.map((c) =>
            c.id === chapter.id ? { ...c, plan: nextPlan } : c,
          ),
          updatedAt: new Date().toISOString().slice(0, 10),
        };
        const localExtracted = extractBibleLocallyFromProject(withPlan, chapter.id);
        return mergeExtractedBible(withPlan, localExtracted, chapter.number).project;
      });
      void patchProjectEntity({
        projectId: project.id,
        kind: "chapter",
        chapterId: chapter.id,
        patch: { plan: nextPlan },
        keepalive: true,
      });
      onAddRun({
        id: runId,
        stage: "تخطيط فصل",
        chapterLabel: `الفصل ${chapter.number}: ${chapter.title}`,
        provider: json.provider || activeProviderId,
        model: json.model || "-",
        promptVersion: json.promptVersion || "chapter-plan-v2.0",
        snapshotId: prevChapter?.latestSnapshot?.id || null,
        branchLabel: "draft",
        status: "completed",
        durationMs: json.durationMs || Date.now() - started,
        costDisplay: json.costDisplay || "غير متاحة من المزود",
        createdAt: new Date().toLocaleString("ar-EG"),
        note: "خطة جديدة بانتظار اعتماد الكاتب.",
        ragCitations: ragSnippets.map((r) => r.title),
      });
      onNotify("تم توليد خطة الفصل ومزامنة الشخصيات والمواقع الجديدة في الموسوعة.");
    } catch (e) {
      if (e instanceof Error && e.name === "AbortError") return;
      onNotify("تعذّر الاتصال بالخادم.", true);
    } finally {
      setBusyAction(null);
      setActiveRunId(null);
    }
  };

  const handleDraftChapter = async () => {
    if (!chapter) return;
    if (chapter.plan.approvalStatus !== "approved") {
      onNotify("بوابة الجودة: اعتمد خطة الفصل أولًا قبل صياغة المسودة.", true);
      return;
    }
    const runId = `run-${Date.now()}`;
    const abort = new AbortController();
    clientAbortRef.current = abort;
    setActiveRunId(runId);
    setBusyAction("draft");
    const started = Date.now();
    const ragSnippets = project.enableRagForNarrative
      ? retrieveApprovedContext(
          project.knowledgeLibrary,
          `${project.discovery.primaryGenre} ${project.discovery.tone} ${chapter.title} ${chapter.plan.objective} ${chapter.plan.scenes.map((s) => s.title).join(" ")} dialogue monologue voice subtext`,
          6,
          "text",
        )
      : [];
    try {
      const res = await fetch("/api/studio/draft-chapter", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: abort.signal,
        body: JSON.stringify({
          providerId: activeProviderId,
          modelOverride: activeTextModel,
          runId,
          ragSnippets,
          enableRagForNarrative: Boolean(project.enableRagForNarrative),
          guardrails: resolveGuardrails(project),
          projectTitle: project.title,
          chapterNumber: chapter.number,
          chapterTitle: chapter.title,
          tone: project.discovery.tone,
          discovery: project.discovery,
          synopsis: project.synopsis,
          narrativeToneMode: project.narrativeToneMode || "auto",
          plan: chapter.plan,
          planApproved: chapter.plan.approvalStatus === "approved",
          arcContext: resolveChapterArcContext(project, chapter),
          prevRecap,
          canonFacts: project.worldFacts.filter(
            (f) => f.status === "locked" || f.status === "approved",
          ),
          characters: buildCharactersLlmContext(project, chapter.number, "draft"),
          outfits: buildOutfitsLlmContext(project, chapter.number),
          environments: buildEnvironmentsLlmContext(project),
          avoids: project.discovery.avoids,
          targetPanelCount,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        onNotify(json.error || "تعذّر توليد المسودة.", true);
        return;
      }
      const normalizedBeats = normalizeStructuredDraftBeats(
        json.data.structuredBeats,
        project.characters,
        chapter.plan.scenes[0]?.locationName || project.environments[0]?.name || "",
      );
      const revNumber =
        chapter.revisions.length > 0
          ? Math.max(...chapter.revisions.map((r) => r.revisionNumber)) + 1
          : 1;
      const nowIso = new Date().toISOString();
      const newRev: ChapterRevision = {
        id: `rev-${Date.now()}`,
        revisionNumber: revNumber,
        text:
          json.data.draftText ||
          (normalizedBeats.length > 0 ? formatStructuredBeatsAsProse(normalizedBeats) : ""),
        structuredBeats: normalizedBeats.length > 0 ? normalizedBeats : undefined,
        recapAfter: json.data.recapAfterChapter || "",
        createdAt: nowIso,
        updatedAt: nowIso,
        sourceLabel: `مسودة (${json.provider || activeProviderId} · ${json.model || "-"})`,
        providerRunId: runId,
        approvalStatus: "pending",
        ragCitations: ragSnippets.map((r) => ({
          workId: r.workId,
          title: r.title,
          licenseName: r.licenseName,
        })),
        note:
          Array.isArray(json.data.selfCheckNotes) && json.data.selfCheckNotes.length > 0
            ? json.data.selfCheckNotes.join(" · ")
            : `مسودة مهيكلة مولدة من خطة الفصل (${normalizedBeats.length} نبضة).`,
      };
      const updatedChapterObj: ChapterEntry = {
        ...chapter,
        status: chapter.status === "canon" ? "canon" : "review",
        editedAfterCanon: chapter.status === "canon" ? true : chapter.editedAfterCanon,
        revisions: [...chapter.revisions, newRev],
        activeRevisionId: newRev.id,
      };
      updateChapter(() => updatedChapterObj);
      void patchProjectEntity({
        projectId: project.id,
        kind: "chapter",
        chapterId: chapter.id,
        patch: {
          status: updatedChapterObj.status,
          editedAfterCanon: updatedChapterObj.editedAfterCanon,
          revisions: updatedChapterObj.revisions,
          activeRevisionId: updatedChapterObj.activeRevisionId,
        },
        keepalive: true,
      });
      onAddRun({
        id: runId,
        stage: "صياغة فصل",
        chapterLabel: `الفصل ${chapter.number} — النسخة ${revNumber}`,
        provider: json.provider || activeProviderId,
        model: json.model || "-",
        promptVersion: json.promptVersion || "chapter-draft-v2.0",
        snapshotId: prevChapter?.latestSnapshot?.id || null,
        branchLabel: "draft",
        status: "completed",
        durationMs: json.durationMs || Date.now() - started,
        costDisplay: json.costDisplay || "غير متاحة من المزود",
        createdAt: new Date().toLocaleString("ar-EG"),
        note: "لم تُستبدل النسخ المعتمدة السابقة.",
        ragCitations: ragSnippets.map((r) => r.title),
      });
      setStageTab("script");

      const syncRunId = `run-bible-${Date.now()}`;
      const projectWithNewDraft: StudioProject = {
        ...project,
        chapters: project.chapters.map((c) => (c.id === chapter.id ? updatedChapterObj : c)),
      };
      try {
        const synced = await syncProjectBible({
          project: projectWithNewDraft,
          targetChapter: updatedChapterObj,
          mode: "ai",
          runId: syncRunId,
          signal: abort.signal,
        });
        let syncStats = {
          addedCharacters: 0,
          updatedCharacters: 0,
          addedOutfits: 0,
          addedEnvironments: 0,
          addedPropCards: 0,
          addedMotionRules: 0,
          addedFacts: 0,
        };
        onUpdateProject((prev) => {
          const merged = mergeExtractedBible(prev, synced.payload, chapter.number);
          syncStats = { ...merged.stats, addedPropCards: merged.stats.addedPropCards || 0 };
          const targetCh = merged.project.chapters.find((c) => c.id === chapter.id);
          if (!targetCh) return merged.project;
          return syncChapterLocationsAndPositionsFromDraft(merged.project, chapter.id).project;
        });
        if (synced.source === "ai") {
          onAddRun(
            buildBibleSyncRunLog({
              runId: syncRunId,
              projectTitle: project.title,
              chapterLabel: `الفصل ${chapter.number}`,
              provider: synced.provider,
              model: synced.model,
              durationMs: synced.durationMs,
              stats: syncStats,
            }),
          );
        }
        const addedTotal =
          syncStats.addedCharacters +
          syncStats.addedOutfits +
          syncStats.addedEnvironments +
          syncStats.addedPropCards +
          syncStats.addedMotionRules +
          syncStats.addedFacts;
        onNotify(
          addedTotal > 0
            ? `أُنشئت المسودة ${revNumber} (${normalizedBeats.length} نبضة) وأُضيف للموسوعة: ${syncStats.addedCharacters} شخصيات، ${syncStats.addedEnvironments} مواقع، ${syncStats.addedPropCards} مقتنيات.`
            : `أُنشئت المسودة رقم ${revNumber} (${normalizedBeats.length} نبضة مهيكلة) وقُفلت قائمة حضور الفصل.`,
        );
      } catch {
        onNotify(`أُنشئت المسودة رقم ${revNumber} دون استبدال النسخ السابقة.`);
      }
    } catch (e) {
      if (e instanceof Error && e.name === "AbortError") return;
      onNotify("تعذّر الاتصال بالخادم.", true);
    } finally {
      setBusyAction(null);
      setActiveRunId(null);
    }
  };

  const handleSyncBibleFromChapter = async (mode: "ai" | "local" = "ai") => {
    if (!chapter) return;
    const syncRunId = `run-bible-${Date.now()}`;
    const abort = new AbortController();
    clientAbortRef.current = abort;
    if (mode === "ai") {
      setActiveRunId(syncRunId);
      setBusyAction("bible-sync");
    }
    try {
      const synced = await syncProjectBible({
        project,
        targetChapter: chapter,
        mode,
        runId: syncRunId,
        signal: abort.signal,
      });
      let syncStats = {
        addedCharacters: 0,
        updatedCharacters: 0,
        addedOutfits: 0,
        addedEnvironments: 0,
        addedPropCards: 0,
        addedMotionRules: 0,
        addedFacts: 0,
      };
      onUpdateProject((prev) => {
        const merged = mergeExtractedBible(prev, synced.payload, chapter.number);
        syncStats = { ...merged.stats, addedPropCards: merged.stats.addedPropCards || 0 };
        return merged.project;
      });
      if (synced.source === "ai") {
        onAddRun(
          buildBibleSyncRunLog({
            runId: syncRunId,
            projectTitle: project.title,
            chapterLabel: `الفصل ${chapter.number}`,
            provider: synced.provider,
            model: synced.model,
            durationMs: synced.durationMs,
            stats: syncStats,
          }),
        );
      }
      const totalAdded =
        syncStats.addedCharacters +
        syncStats.addedOutfits +
        syncStats.addedEnvironments +
        syncStats.addedPropCards +
        syncStats.addedMotionRules +
        syncStats.addedFacts;
      if (totalAdded > 0 || syncStats.updatedCharacters > 0) {
        onNotify(
          `تحدّثت الموسوعة: +${syncStats.addedCharacters} شخصيات، +${syncStats.addedOutfits} أزياء، +${syncStats.addedEnvironments} مواقع، +${syncStats.addedPropCards} مقتنيات، +${syncStats.addedMotionRules} قواعد كاميرا، +${syncStats.addedFacts} حقائق.`,
        );
      } else {
        onNotify(
          synced.errorMessage || "الموسوعة محدثة بالفعل — لم تظهر عناصر جديدة غير مسجلة في هذا الفصل.",
        );
      }
    } catch (e) {
      if (e instanceof Error && e.name === "AbortError") return;
      onNotify("تعذّر تحديث الموسوعة من الفصل.", true);
    } finally {
      if (mode === "ai") {
        setBusyAction(null);
        setActiveRunId(null);
      }
    }
  };

  const handleAiAudit = async () => {
    if (!chapter) return;
    const text = activeRevision?.text || "";
    if (!text.trim()) {
      onNotify("اكتب أو ولّد مسودة أولًا قبل التدقيق.", true);
      return;
    }
    const runId = `run-${Date.now()}`;
    const abort = new AbortController();
    clientAbortRef.current = abort;
    setActiveRunId(runId);
    setBusyAction("audit");
    const started = Date.now();
    try {
      const res = await fetch("/api/studio/audit-continuity", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: abort.signal,
        body: JSON.stringify({
          providerId: activeProviderId,
          modelOverride: activeTextModel,
          runId,
          guardrails: resolveGuardrails(project),
          chapterNumber: chapter.number,
          textToAudit: text,
          chapterPlan: chapter.plan,
          arcContext: resolveChapterArcContext(project, chapter),
          canonFacts: project.worldFacts,
          characters: project.characters.map((c) => ({
            name: c.canonicalName,
            injuries: c.currentInjuries,
            knowledge: c.knowledgeMatrix,
          })),
          outfits: project.outfits.map((o) => ({
            label: o.label,
            validFrom: o.validFromChapter,
            validTo: o.validToChapter,
          })),
          avoids: project.discovery.avoids,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        onNotify(json.error || "تعذّر تشغيل تدقيق الاستمرارية.", true);
        return;
      }
      const mapped: ContinuityIssue[] = Array.isArray(json.data.issues)
        ? json.data.issues.map(
            (
              i: {
                severity: string;
                category: string;
                excerpt: string;
                explanation: string;
                suggestion: string;
              },
              idx: number,
            ) => ({
              id: `ai-issue-${Date.now()}-${idx}`,
              severity:
                i.severity === "error" || i.severity === "warning" ? i.severity : "note",
              category: i.category,
              excerpt: i.excerpt,
              explanation: i.explanation,
              suggestion: i.suggestion,
              source: "ai" as const,
            }),
          )
        : [];
      updateChapter((ch) => ({ ...ch, continuityIssues: mapped }));
      onAddRun({
        id: `run-${Date.now()}`,
        stage: "تدقيق استمرارية",
        chapterLabel: `الفصل ${chapter.number}`,
        provider: json.provider || "gemini-server",
        model: json.model || "gemini-helium",
        promptVersion: json.promptVersion || "continuity-audit-v1.0",
        snapshotId: chapter.latestSnapshot?.id || null,
        branchLabel: "audit",
        status: "completed",
        durationMs: json.durationMs || Date.now() - started,
        costDisplay: "غير متاحة من المزود",
        createdAt: new Date().toLocaleString("ar-EG"),
        note: json.data.summary || `رُصدت ${mapped.length} ملاحظة.`,
      });
      onNotify(
        mapped.length === 0
          ? "اكتمل التدقيق: لا توجد تعارضات مع الحقائق المقفلة."
          : `اكتمل التدقيق: رُصدت ${mapped.length} ملاحظة للمراجعة.`,
      );
    } catch (e) {
      if (e instanceof Error && e.name === "AbortError") return;
      onNotify("تعذّر الاتصال بالخادم.", true);
    } finally {
      setBusyAction(null);
      setActiveRunId(null);
    }
  };

  const handleAutoFixContinuityIssues = async () => {
    if (!chapter) return;
    const text = activeRevision?.text || "";
    if (!text.trim()) {
      onNotify("لا توجد مسودة حالية لإصلاح الملاحظات فيها.", true);
      return;
    }
    if (allIssues.length === 0) {
      onNotify("لا توجد ملاحظات استمرارية تحتاج إلى إصلاح.");
      return;
    }
    const runId = `run-fix-${Date.now()}`;
    const abort = new AbortController();
    clientAbortRef.current = abort;
    setActiveRunId(runId);
    setBusyAction("continuity-fix");
    const started = Date.now();
    try {
      const res = await fetch("/api/studio/fix-continuity-issues", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: abort.signal,
        body: JSON.stringify({
          providerId: activeProviderId,
          modelOverride: activeTextModel,
          runId,
          guardrails: resolveGuardrails(project),
          chapterNumber: chapter.number,
          chapterTitle: chapter.title,
          draftText: text,
          structuredBeats: activeRevision?.structuredBeats || [],
          issues: allIssues.map((iss) => ({
            severity: iss.severity,
            category: iss.category,
            explanation: iss.explanation,
            suggestion: iss.suggestion,
          })),
          chapterPlan: chapter.plan,
          arcContext: resolveChapterArcContext(project, chapter),
          canonFacts: project.worldFacts,
          characters: project.characters.map((c) => ({
            id: c.id,
            canonicalName: c.canonicalName,
            aliases: Array.isArray(c.aliases) ? c.aliases : [],
            name: c.canonicalName,
            role: c.role,
            injuries: c.currentInjuries,
            visualFixed: c.visualFixed,
          })),
          outfits: project.outfits.map((o) => ({
            label: o.label,
            validFrom: o.validFromChapter,
            validTo: o.validToChapter,
            frontDesc: o.frontDesc,
          })),
          environments: project.environments.map((e) => ({
            name: e.name,
            landmarks: e.landmarks,
            lightingDefault: e.lightingDefault,
          })),
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.data?.draftText) {
        onNotify(json.error || "تعذّر إصلاح ملاحظات الاستمرارية تلقائيًا.", true);
        return;
      }

      const revNumber =
        chapter.revisions.length > 0
          ? Math.max(...chapter.revisions.map((r) => r.revisionNumber)) + 1
          : 1;
      const fixedBeats = Array.isArray(json.data.structuredBeats)
        ? json.data.structuredBeats
        : activeRevision?.structuredBeats || [];
      const appliedFixes: string[] = Array.isArray(json.data.appliedFixes)
        ? json.data.appliedFixes
        : [];
      const fixedSummary =
        typeof json.data.fixedSummary === "string" && json.data.fixedSummary.trim()
          ? json.data.fixedSummary.trim()
          : `إصلاح ${allIssues.length} ملاحظة استمرارية في المسودة.`;
      const nowIso = new Date().toISOString();

      const newRev: ChapterRevision = {
        id: `rev-${Date.now()}`,
        revisionNumber: revNumber,
        text: String(json.data.draftText),
        structuredBeats: fixedBeats.length > 0 ? fixedBeats : undefined,
        recapAfter: activeRevision?.recapAfter || "",
        createdAt: nowIso,
        updatedAt: nowIso,
        sourceLabel: `إصلاح استمرارية تلقائي (${json.provider || activeProviderId} · ${json.model || "-"})`,
        providerRunId: runId,
        approvalStatus: "pending",
        ragCitations: activeRevision?.ragCitations || [],
        note:
          appliedFixes.length > 0
            ? `${fixedSummary} — (${appliedFixes.join(" · ")})`
            : fixedSummary,
      };

      const updatedChapterObj: ChapterEntry = {
        ...chapter,
        status: chapter.status === "canon" ? "canon" : "review",
        editedAfterCanon: chapter.status === "canon" ? true : chapter.editedAfterCanon,
        revisions: [...chapter.revisions, newRev],
        activeRevisionId: newRev.id,
        continuityIssues: [],
      };
      updateChapter(() => updatedChapterObj);
      void patchProjectEntity({
        projectId: project.id,
        kind: "chapter",
        chapterId: chapter.id,
        patch: {
          status: updatedChapterObj.status,
          editedAfterCanon: updatedChapterObj.editedAfterCanon,
          revisions: updatedChapterObj.revisions,
          activeRevisionId: updatedChapterObj.activeRevisionId,
          continuityIssues: [],
        },
        keepalive: true,
      });

      onAddRun({
        id: runId,
        stage: "إصلاح استمرارية تلقائي",
        chapterLabel: `الفصل ${chapter.number} — النسخة ${revNumber}`,
        provider: json.provider || activeProviderId,
        model: json.model || "-",
        promptVersion: json.promptVersion || "continuity-auto-fix-v1.0",
        snapshotId: chapter.latestSnapshot?.id || null,
        branchLabel: "continuity-fix",
        status: "completed",
        durationMs: json.durationMs || Date.now() - started,
        costDisplay: json.costDisplay || "غير متاحة من المزود",
        createdAt: new Date().toLocaleString("ar-EG"),
        note: fixedSummary,
      });

      onNotify(`أُنشئت المسودة رقم ${revNumber}: ${fixedSummary}`);
    } catch (e) {
      if (e instanceof Error && e.name === "AbortError") return;
      onNotify("تعذّر الاتصال بالخادم لإصلاح ملاحظات الاستمرارية.", true);
    } finally {
      setBusyAction(null);
      setActiveRunId(null);
    }
  };

  return {
    handleGeneratePlan,
    handleDraftChapter,
    handleSyncBibleFromChapter,
    handleAiAudit,
    handleAutoFixContinuityIssues,
  };
}
