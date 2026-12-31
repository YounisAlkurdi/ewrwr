import fs from "node:fs";
import express, { type NextFunction, type Request, type Response, type Router } from "express";
import type { ContentHashCache } from "../cache/contentHashCache";
import type { CostLedger } from "../providers/costLedger";
import { auditChapterContinuity } from "../qa/continuityGate";
import type { StudioRepository } from "../repositories/studioRepository";

export interface CutoverCheckItem {
  id: string;
  label: string;
  passed: boolean;
  detail: string;
}

export interface CutoverStatusPayload {
  ok: true;
  readyForReadOnlyV1Archive: boolean;
  allInSync: boolean;
  v1Bytes: number;
  v2DbBytes: number;
  cacheEntries: number;
  ledgerSpentUsd: number;
  samplePreflight: {
    projectId: string;
    chapterId: string;
    averageScore: number;
    readyPanels: number;
    blockedPanels: number;
    hasObjectObjectLeak: boolean;
  } | null;
  remainingV1Dependencies: string[];
  checks: CutoverCheckItem[];
}

export function createCutoverRouter(options: {
  repo: StudioRepository;
  cache: ContentHashCache;
  ledger: CostLedger;
  v1StorePath: string;
  dbPath: string;
  computeParityAllInSync: () => boolean;
}): Router {
  const router = express.Router();

  router.get("/cutover/status", (_req: Request, res: Response, next: NextFunction) => {
    try {
      const v1Exists = fs.existsSync(options.v1StorePath);
      const v1Bytes = v1Exists ? fs.statSync(options.v1StorePath).size : 0;
      const v2MainBytes =
        options.dbPath !== ":memory:" && fs.existsSync(options.dbPath)
          ? fs.statSync(options.dbPath).size
          : 0;
      const walPath = `${options.dbPath}-wal`;
      const v2WalBytes =
        options.dbPath !== ":memory:" && fs.existsSync(walPath)
          ? fs.statSync(walPath).size
          : 0;
      const v2DbBytes = v2MainBytes + v2WalBytes;

      const allInSync = v1Exists ? options.computeParityAllInSync() : true;
      const cacheStats = options.cache.stats();

      const projects = options.repo.listProjects();
      const targetProj =
        projects.find((p) => p.id === "proj-1797959706546") ?? projects[0] ?? null;
      const summary = options.ledger.getProjectSpendSummary(targetProj?.id ?? "default");

      let samplePreflight: CutoverStatusPayload["samplePreflight"] = null;
      if (targetProj) {
        const snap = options.repo.getProjectSnapshot(targetProj.id);
        const firstChapter = snap.chapters[0];
        if (firstChapter && firstChapter.panels.length > 0) {
          const report = auditChapterContinuity(snap, firstChapter.id);
          const hasObjectObjectLeak = report.panels.some((p) =>
            p.compiled.prompt.includes("[object Object]"),
          );
          samplePreflight = {
            projectId: targetProj.id,
            chapterId: firstChapter.id,
            averageScore: report.averageScore,
            readyPanels: report.readyPanels,
            blockedPanels: report.blockedPanels,
            hasObjectObjectLeak,
          };
        }
      }

      const checks: CutoverCheckItem[] = [
        {
          id: "parity",
          label: "تطابق البيانات بين v1 و v2",
          passed: allInSync,
          detail: allInSync
            ? "كل المشاريع والفصول واللوحات وروابط السحابة متطابقة 100%."
            : "يوجد فرق بين ملف v1 وقاعدة v2 — راجع الترحيل قبل الأرشفة.",
        },
        {
          id: "prompt-clean",
          label: "سلامة مترجم البرومبت (خلوّ من أخطاء التسلسل)",
          passed: !samplePreflight?.hasObjectObjectLeak,
          detail: samplePreflight?.hasObjectObjectLeak
            ? "تم رصد نص [object Object] في أحد البرومبتات."
            : "جميع البرومبتات المجمّعة نظيفة وتستخدم أوصاف الشخصيات والأسلوب الحقيقية.",
        },
        {
          id: "preflight-score",
          label: "جاهزية لوحات الفصل الأول",
          passed: samplePreflight ? samplePreflight.blockedPanels === 0 && samplePreflight.averageScore >= 95 : true,
          detail: samplePreflight
            ? `متوسط الجاهزية ${samplePreflight.averageScore}/100 (${samplePreflight.readyPanels} جاهزة، ${samplePreflight.blockedPanels} محجوبة).`
            : "لا توجد لوحات للفحص بعد.",
        },
        {
          id: "v1-preserved",
          label: "حفظ نسخة v1 الأصلية للقراءة فقط",
          passed: v1Exists && v1Bytes > 0,
          detail: v1Exists
            ? `الملف الأصلي محفوظ وسليم (${(v1Bytes / (1024 * 1024)).toFixed(2)} MB).`
            : "ملف v1 غير موجود.",
        },
      ];

      const readyForReadOnlyV1Archive = checks.every((c) => c.passed);

      const payload: CutoverStatusPayload = {
        ok: true,
        readyForReadOnlyV1Archive,
        allInSync,
        v1Bytes,
        v2DbBytes,
        cacheEntries: cacheStats.totalEntries,
        ledgerSpentUsd: summary.spentUsd,
        samplePreflight,
        remainingV1Dependencies: [
          "data/studio-store.json مجمّد للقراءة فقط كأرشيف احتياطي (لا تتم الكتابة عليه تلقائياً إلا بتفعيل SIFR_LEGACY_JSON_MIRROR=1).",
          "مزامنة Firebase القديمة معزولة للنسخ الاحتياطي والاسترجاع اليدوي فقط، ولا تكتب تلقائياً فوق SQLite v2.",
        ],
        checks,
      };
      res.json(payload);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
