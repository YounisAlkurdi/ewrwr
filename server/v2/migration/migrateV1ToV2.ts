import {
  computeContentHash,
  isPermanentCloudUrl,
  normalizeEntityKey,
  nowIso,
  sanitizeAssetCategory,
  sanitizeBubbleKind,
  sanitizeChapterStatus,
} from "../domain/entities";
import type { StudioRepository } from "../repositories/studioRepository";

export interface MigrationReport {
  projectsMigrated: number;
  chaptersMigrated: number;
  revisionsMigrated: number;
  charactersMigrated: number;
  outfitsMigrated: number;
  environmentsMigrated: number;
  subLandmarksMigrated: number;
  propCardsMigrated: number;
  panelsMigrated: number;
  worldFactsMigrated: number;
  motionRulesMigrated: number;
  skippedDeleted: number;
  repairedBubbles: number;
  dedupedSubLandmarks: number;
  dedupedProps: number;
  fixedEnvBindings: number;
  preservedCloudUrls: number;
  warnings: string[];
}

function asObj(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

function asArr(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}

function asStr(v: unknown, fallback = ""): string {
  return typeof v === "string" ? v : fallback;
}

function safeV1Url(v: unknown, warnings: string[], label: string): string | null {
  if (typeof v !== "string" || !v.trim()) return null;
  const t = v.trim();
  if (t.startsWith("https://") || t.startsWith("http://") || t.startsWith("/api/media/")) {
    return t;
  }
  warnings.push(`تجاهل رابط غير مدعوم (${t.slice(0, 24)}...) في ${label}`);
  return null;
}

function toStringSet(v: unknown): Set<string> {
  const out = new Set<string>();
  for (const item of asArr(v)) {
    if (typeof item === "string" && item.trim()) out.add(item.trim());
  }
  return out;
}

/**
 * Deduplicates items by normalized Arabic/Latin key, always preferring the entry
 * that carries a permanent https:// URL (so images are never lost during dedup).
 */
function dedupeByNormalizedKey<T extends Record<string, unknown>>(
  items: T[],
  urlField: string,
): { kept: T[]; droppedCount: number } {
  const chosen = new Map<string, T>();
  let droppedCount = 0;

  for (const item of items) {
    const rawName = asStr(item.name).trim();
    const key = normalizeEntityKey(rawName);
    if (!key) {
      droppedCount += 1;
      continue;
    }
    const existing = chosen.get(key);
    if (!existing) {
      chosen.set(key, item);
      continue;
    }
    droppedCount += 1;
    const existingHasCloud = isPermanentCloudUrl(asStr(existing[urlField]));
    const nextHasCloud = isPermanentCloudUrl(asStr(item[urlField]));
    if (!existingHasCloud && nextHasCloud) {
      chosen.set(key, item);
    }
  }
  return { kept: Array.from(chosen.values()), droppedCount };
}

/**
 * Idempotent, transactional migrator from v1 `studio-store.json` into v2 SQLite.
 * - Never mutates v1 input.
 * - Respects v1 tombstones (`deletedEnvironmentIds`, `deletedCharacterIds`, `deletedOutfitIds`)
 *   AND existing v2 soft-deletes so deleted items are never resurrected on re-run.
 * - Deduplicates repeated `subLandmarks` & `propCards` by Arabic/Unicode normalized key.
 * - Assigns deterministic IDs to any bubble missing an `id`.
 * - Clears dangling `environmentId` / `subLandmarkId` references on panels instead of failing.
 */
export function migrateV1StoreToV2(v1StoreRaw: unknown, repo: StudioRepository): MigrationReport {
  const store = asObj(v1StoreRaw);
  const rawProjects = asArr(store.projects);

  const report: MigrationReport = {
    projectsMigrated: 0,
    chaptersMigrated: 0,
    revisionsMigrated: 0,
    charactersMigrated: 0,
    outfitsMigrated: 0,
    environmentsMigrated: 0,
    subLandmarksMigrated: 0,
    propCardsMigrated: 0,
    panelsMigrated: 0,
    worldFactsMigrated: 0,
    motionRulesMigrated: 0,
    skippedDeleted: 0,
    repairedBubbles: 0,
    dedupedSubLandmarks: 0,
    dedupedProps: 0,
    fixedEnvBindings: 0,
    preservedCloudUrls: 0,
    warnings: [],
  };

  repo.withTransaction(() => {
    for (const pRaw of rawProjects) {
      const p = asObj(pRaw);
      const projectId = asStr(p.id).trim();
      if (!projectId) {
        report.warnings.push("تخطي مشروع بلا معرّف (id).");
        continue;
      }

      const projState = repo.getRowState("projects", projectId);
      if (projState === "deleted") {
        report.skippedDeleted += 1;
        continue;
      }

      const deletedEnvIds = toStringSet(p.deletedEnvironmentIds);
      const deletedCharIds = toStringSet(p.deletedCharacterIds);
      const deletedOutfitIds = toStringSet(p.deletedOutfitIds);

      const title = asStr(p.title).trim() || projectId;
      const logline = asStr(p.synopsis || p.logline);
      const metadata: Record<string, unknown> = {
        language: p.language,
        format: p.format,
        styleProfile: p.styleProfile,
        discovery: p.discovery,
        outline: p.outline,
        seasonArcs: p.seasonArcs,
        workflows: p.workflows,
        activeWorkflowId: p.activeWorkflowId,
        seriesCoverUrl: p.seriesCoverUrl,
        v1UpdatedAt: p.updatedAt,
      };

      if (projState === "missing") {
        repo.createProject({ id: projectId, title, logline, metadata });
      }
      report.projectsMigrated += 1;

      // Characters
      const liveCharIds = new Set<string>();
      for (const cRaw of asArr(p.characters)) {
        const c = asObj(cRaw);
        const charId = asStr(c.id).trim();
        const canonicalName = asStr(c.canonicalName || c.name).trim();
        if (!charId || !canonicalName) continue;

        const existingState = repo.getRowState("characters", charId);
        if (existingState === "deleted") {
          report.skippedDeleted += 1;
          continue;
        }
        if (deletedCharIds.has(charId)) {
          if (existingState === "missing") {
            repo.upsertCharacter({
              id: charId,
              projectId,
              canonicalName,
              role: asStr(c.role, "supporting"),
              portraitUrl: null,
              expressionsSheetUrl: null,
              extra: { migratedTombstone: true },
              deletedAt: nowIso(),
            });
          }
          report.skippedDeleted += 1;
          continue;
        }

        const portraitUrl = safeV1Url(c.portraitUrl, report.warnings, `character:${charId}.portraitUrl`);
        const expressionsSheetUrl = safeV1Url(
          c.expressionsSheetUrl,
          report.warnings,
          `character:${charId}.expressionsSheetUrl`,
        );
        if (isPermanentCloudUrl(portraitUrl)) report.preservedCloudUrls += 1;
        if (isPermanentCloudUrl(expressionsSheetUrl)) report.preservedCloudUrls += 1;

        if (existingState === "missing") {
          repo.upsertCharacter({
            id: charId,
            projectId,
            canonicalName,
            role: asStr(c.role, "supporting"),
            portraitUrl,
            expressionsSheetUrl,
            extra: {
              aliases: c.aliases,
              entityType: c.entityType,
              gender: c.gender,
              visualFixed: c.visualFixed,
              exclusions: c.exclusions,
              primaryGarment: c.primaryGarment,
              primaryColorHex: c.primaryColorHex,
              referenceApproved: c.referenceApproved,
            },
          });
        }
        liveCharIds.add(charId);
        report.charactersMigrated += 1;
      }

      // Outfits
      for (const oRaw of asArr(p.outfits)) {
        const o = asObj(oRaw);
        const outfitId = asStr(o.id).trim();
        const name = asStr(o.label || o.name).trim();
        if (!outfitId || !name) continue;

        const existingState = repo.getRowState("outfits", outfitId);
        if (existingState === "deleted") {
          report.skippedDeleted += 1;
          continue;
        }
        if (deletedOutfitIds.has(outfitId)) {
          if (existingState === "missing") {
            repo.upsertOutfit({
              id: outfitId,
              projectId,
              characterId: null,
              name,
              description: "",
              deletedAt: nowIso(),
            });
          }
          report.skippedDeleted += 1;
          continue;
        }

        const refUrl = safeV1Url(o.referenceUrl, report.warnings, `outfit:${outfitId}.referenceUrl`);
        if (isPermanentCloudUrl(refUrl)) report.preservedCloudUrls += 1;
        const charId = asStr(o.characterId).trim();

        if (existingState === "missing") {
          repo.upsertOutfit({
            id: outfitId,
            projectId,
            characterId: charId && liveCharIds.has(charId) ? charId : null,
            name,
            description: asStr(o.frontDesc || o.description),
            referenceUrl: refUrl,
            extra: {
              backDesc: o.backDesc,
              materialsAndColors: o.materialsAndColors,
              conditionState: o.conditionState,
              garmentCategory: o.garmentCategory,
              primaryColorHex: o.primaryColorHex,
              validFromChapter: o.validFromChapter,
              validToChapter: o.validToChapter,
            },
          });
        }
        report.outfitsMigrated += 1;
      }

      // Environments & Sub-landmarks
      const liveEnvIds = new Set<string>();
      const liveSubIds = new Set<string>();
      const subParentMap = new Map<string, string>();
      const tombstonedEnvIds = new Set<string>();

      for (const eRaw of asArr(p.environments)) {
        const e = asObj(eRaw);
        const envId = asStr(e.id).trim();
        const name = asStr(e.name).trim();
        if (!envId || !name) continue;

        const existingState = repo.getRowState("environments", envId);
        if (existingState === "deleted") {
          tombstonedEnvIds.add(envId);
          report.skippedDeleted += 1;
          continue;
        }
        if (deletedEnvIds.has(envId)) {
          tombstonedEnvIds.add(envId);
          if (existingState === "missing") {
            repo.createEnvironment({
              id: envId,
              projectId,
              name,
              deletedAt: nowIso(),
              extra: { migratedTombstone: true },
            });
          }
          report.skippedDeleted += 1;
          continue;
        }

        const refUrl = safeV1Url(e.referenceUrl, report.warnings, `env:${envId}.referenceUrl`);
        if (isPermanentCloudUrl(refUrl)) report.preservedCloudUrls += 1;

        if (existingState === "missing") {
          repo.createEnvironment({
            id: envId,
            projectId,
            name,
            landmarks: asStr(e.landmarks),
            englishDesc: asStr(e.englishDesc),
            lightingDefault: asStr(e.lightingDefault),
            referenceUrl: refUrl,
            referenceUpdatedAt: asStr(e.referenceUpdatedAt) || null,
            extra: {
              compassLayout: e.compassLayout,
              englishLandmarks: e.englishLandmarks,
              weatherAndTime: e.weatherAndTime,
              materialsAndPalette: e.materialsAndPalette,
              sheetMode: e.sheetMode,
              referenceAngles: e.referenceAngles,
            },
          });
        }
        liveEnvIds.add(envId);
        report.environmentsMigrated += 1;

        const rawSubs = asArr(e.subLandmarks).map((s) => asObj(s));
        const { kept: keptSubs, droppedCount } = dedupeByNormalizedKey(rawSubs, "referenceUrl");
        report.dedupedSubLandmarks += droppedCount;

        for (const s of keptSubs) {
          const subId = asStr(s.id).trim();
          const subName = asStr(s.name).trim();
          if (!subId || !subName) continue;

          const subState = repo.getRowState("sub_landmarks", subId);
          if (subState === "deleted") {
            report.skippedDeleted += 1;
            continue;
          }
          const subUrl = safeV1Url(s.referenceUrl, report.warnings, `sub:${subId}.referenceUrl`);
          if (isPermanentCloudUrl(subUrl)) report.preservedCloudUrls += 1;

          if (subState === "missing") {
            repo.createSubLandmark({
              id: subId,
              projectId,
              environmentId: envId,
              name: subName,
              category: sanitizeAssetCategory(s.category ?? "side-landmark"),
              descriptionAr: asStr(s.descriptionAr),
              descriptionEn: asStr(s.descriptionEn || s.englishDesc),
              referenceUrl: subUrl,
              extra: {
                chapterNumbers: s.chapterNumbers,
                locked: s.locked,
                isDetailRef: s.isDetailRef,
              },
            });
          }
          liveSubIds.add(subId);
          subParentMap.set(subId, envId);
          report.subLandmarksMigrated += 1;
        }
      }

      // Prop cards (deduped by Arabic/Unicode normalized key)
      const rawProps = asArr(p.propCards).map((pc) => asObj(pc));
      const { kept: keptProps, droppedCount: droppedProps } = dedupeByNormalizedKey(
        rawProps,
        "heroImageUrl",
      );
      report.dedupedProps += droppedProps;

      for (const pc of keptProps) {
        const propId = asStr(pc.id).trim();
        const name = asStr(pc.name).trim();
        if (!propId || !name) continue;
        const propState = repo.getRowState("prop_cards", propId);
        if (propState === "deleted") {
          report.skippedDeleted += 1;
          continue;
        }
        const heroUrl = safeV1Url(pc.heroImageUrl, report.warnings, `prop:${propId}.heroImageUrl`);
        if (isPermanentCloudUrl(heroUrl)) report.preservedCloudUrls += 1;

        if (propState === "missing") {
          repo.createPropCard({
            id: propId,
            projectId,
            name,
            category: sanitizeAssetCategory(pc.category ?? "prop"),
            canonicalDescAr: asStr(pc.canonicalDescAr),
            canonicalDescEn: asStr(pc.canonicalDescEn),
            defaultGrasp: asStr(pc.defaultGrasp, "palm-cradle"),
            heroImageUrl: heroUrl,
            extra: { useRefInCloseUp: pc.useRefInCloseUp },
          });
        }
        report.propCardsMigrated += 1;
      }

      // World facts & Motion rules
      for (const wfRaw of asArr(p.worldFacts)) {
        const wf = asObj(wfRaw);
        const id = asStr(wf.id).trim();
        const fact = asStr(wf.fact).trim();
        if (!id || !fact) continue;
        if (repo.getRowState("world_facts", id) === "missing") {
          repo.upsertWorldFact({
            id,
            projectId,
            fact,
            category: asStr(wf.category, "world"),
            extra: {
              validFromChapter: wf.validFromChapter,
              validToChapter: wf.validToChapter,
              status: wf.status,
              sourceNote: wf.sourceNote,
            },
          });
        }
        report.worldFactsMigrated += 1;
      }

      for (const mrRaw of asArr(p.motionRules)) {
        const mr = asObj(mrRaw);
        const id = asStr(mr.id).trim();
        const shotName = asStr(mr.shotName).trim();
        if (!id || !shotName) continue;
        if (repo.getRowState("motion_rules", id) === "missing") {
          repo.upsertMotionRule({
            id,
            projectId,
            shotName,
            description: asStr(mr.narrativeUse || mr.description),
            extra: {
              framingCode: mr.framingCode,
              cameraAngle: mr.cameraAngle,
              axisRule: mr.axisRule,
            },
          });
        }
        report.motionRulesMigrated += 1;
      }

      // Chapters, Revisions, Panels
      for (const chRaw of asArr(p.chapters)) {
        const ch = asObj(chRaw);
        const chId = asStr(ch.id).trim();
        if (!chId) continue;

        const chState = repo.getRowState("chapters", chId);
        if (chState === "deleted") {
          report.skippedDeleted += 1;
          continue;
        }
        const chNum =
          typeof ch.number === "number" && Number.isInteger(ch.number) && ch.number >= 0 ? ch.number : 0;
        const chTitle = asStr(ch.title).trim() || `الفصل ${chNum}`;

        if (chState === "missing") {
          repo.createChapter({
            id: chId,
            projectId,
            number: chNum,
            title: chTitle,
            arcName: asStr(ch.arcName),
            status: sanitizeChapterStatus(ch.status),
            planJson: asObj(ch.plan),
          });
        }
        report.chaptersMigrated += 1;

        const activeRevId = asStr(ch.activeRevisionId).trim() || null;
        for (const rRaw of asArr(ch.revisions)) {
          const r = asObj(rRaw);
          const revId = asStr(r.id).trim();
          if (!revId) continue;
          const rState = repo.getRowState("revisions", revId);
          if (rState === "deleted") {
            report.skippedDeleted += 1;
            continue;
          }
          if (rState === "missing") {
            const text = asStr(r.text);
            repo.addRevision({
              id: revId,
              projectId,
              chapterId: chId,
              label: asStr(r.sourceLabel || r.label || `مراجعة #${asStr(String(r.revisionNumber ?? ""))}`),
              text,
              setActive: activeRevId === revId,
            });
          }
          report.revisionsMigrated += 1;
        }

        const rawPanels = asArr(ch.panels);
        for (let idx = 0; idx < rawPanels.length; idx += 1) {
          const pn = asObj(rawPanels[idx]);
          const panelId = asStr(pn.id).trim();
          if (!panelId) continue;
          const pnState = repo.getRowState("panels", panelId);
          if (pnState === "deleted") {
            report.skippedDeleted += 1;
            continue;
          }

          const orderIndex =
            typeof pn.orderIndex === "number" && Number.isInteger(pn.orderIndex) && pn.orderIndex >= 0
              ? pn.orderIndex
              : idx;

          let envId = asStr(pn.environmentId).trim() || null;
          let subId = asStr(pn.subLandmarkId).trim() || null;

          if (envId && (tombstonedEnvIds.has(envId) || !liveEnvIds.has(envId))) {
            report.warnings.push(`إزالة ربط مكان مفقود/محذوف (${envId}) من اللوحة ${panelId}`);
            report.fixedEnvBindings += 1;
            envId = null;
          }
          if (subId && !liveSubIds.has(subId)) {
            report.warnings.push(`إزالة ربط معلم فرعي مفقود/محذوف (${subId}) من اللوحة ${panelId}`);
            report.fixedEnvBindings += 1;
            subId = null;
          }
          if (envId && subId && subParentMap.get(subId) !== envId) {
            report.warnings.push(`فك معلم فرعي غير متطابق (${subId}) عن المكان (${envId}) في اللوحة ${panelId}`);
            report.fixedEnvBindings += 1;
            subId = null;
          }

          const imgUrl = safeV1Url(pn.imageUrl, report.warnings, `panel:${panelId}.imageUrl`);
          if (isPermanentCloudUrl(imgUrl)) report.preservedCloudUrls += 1;

          // Repair bubbles missing IDs deterministically
          const repairedBubbles = asArr(pn.bubbles).map((bRaw, bIdx) => {
            const b = asObj(bRaw);
            const existingId = asStr(b.id).trim();
            const bubbleId =
              existingId ||
              `b-${panelId}-${bIdx}-${computeContentHash(`${asStr(b.speaker)}:${asStr(b.text)}`).slice(0, 6)}`;
            if (!existingId) {
              report.repairedBubbles += 1;
            }
            return {
              id: bubbleId,
              kind: sanitizeBubbleKind(b.kind),
              speaker: asStr(b.speaker),
              text: asStr(b.text),
              extra: {
                register: b.register,
                stylePresetId: b.stylePresetId,
                xPercent: b.xPercent,
                yPercent: b.yPercent,
                widthPercent: b.widthPercent,
                tail: b.tail,
              },
            };
          });

          if (pnState === "missing") {
            repo.createPanel({
              id: panelId,
              projectId,
              chapterId: chId,
              orderIndex,
              sceneIndex: typeof pn.sceneIndex === "number" ? pn.sceneIndex : 0,
              environmentId: envId,
              subLandmarkId: subId,
              shotType: asStr(pn.shotType),
              action: asStr(pn.action),
              englishVisualPrompt: asStr(pn.englishVisualPrompt),
              graspType: asStr(pn.graspType, "rest"),
              activePropName: asStr(pn.activePropName),
              imageUrl: imgUrl,
              naturalWidth: typeof pn.naturalWidth === "number" ? pn.naturalWidth : null,
              naturalHeight: typeof pn.naturalHeight === "number" ? pn.naturalHeight : null,
              gateStatus: asStr(pn.gateStatus, "pending"),
              bubbles: repairedBubbles,
              extra: {
                cameraAngle: pn.cameraAngle,
                characterIds: pn.characterIds,
                lighting: pn.lighting,
                colorMood: pn.colorMood,
                frameShape: pn.frameShape,
                beatRole: pn.beatRole,
              },
            });
          }
          report.panelsMigrated += 1;
        }
      }

      repo.logAudit(
        projectId,
        "project",
        projectId,
        "migrate",
        null,
        `migrated ch=${report.chaptersMigrated} env=${report.environmentsMigrated} panels=${report.panelsMigrated}`,
      );
    }
  });

  return report;
}
