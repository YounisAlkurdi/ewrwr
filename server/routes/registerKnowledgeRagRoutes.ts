import crypto from "crypto";
import type { Express, Request, Response } from "express";
import fs from "fs";
import path from "path";
import {
  approveAndIndexWork,
  deleteWorkCorpusArtifacts,
  deleteWorksCorpusArtifactsBatch,
  detectLongVerbatimOverlap,
  extractPdfTextWithOcrGate,
  fetchAndIndexVerifiedManhwaPdLibrary,
  getEmbeddingEngineState,
  getRagOverviewStats,
  initStarterRagMaterialsForProject,
  loadChunksIndex,
  readWorkFullTextForReview,
  reembedAllChunksWithBgeM3,
  runRagEvalBenchmark,
  searchRagCollections,
  storeAndIndexTextWork,
  syncSeriesCollectionForProject,
} from "../ragEngine";
import { sanitizeAndUpgradeKnowledgeLibrary } from "../../src/lib/knowledgeRag";
import type { KnowledgeWork, RagCollection, StudioProject } from "../../src/types/studio";

export interface KnowledgeRagRouteDeps {
  app: Express;
  dataDir: string;
  readProjectsFromStoreSync: () => StudioProject[];
  writeProjectsToStoreSync: (
    projects: StudioProject[],
    expectedRevision?: number,
    deletedProjectIds?: string[],
    reason?: string,
  ) => { revision: number; updatedAt: string };
  hasLiveStore: () => boolean;
  resolveProviderId: (providerId: string) => any;
  runStructuredProvider: (
    providerId: any,
    systemInstruction: string,
    prompt: string,
    schema: Record<string, unknown>,
    workflowVersion: string,
    runId?: string,
  ) => Promise<{ data: any; provider: string; model: string }>;
}

const MULTI_DOMAIN_BOOK_THEMES = [
  { domain: "success", q: "biography self help invention survival robinson", tags: ["success", "survival", "biography", "قصة نجاح", "صعود", "بقاء"] },
  { domain: "horror", q: "gothic horror ghost supernatural phantom", tags: ["horror", "gothic", "nightmare", "رعب", "أشباح", "كابوس"] },
  { domain: "deception", q: "revenge mystery conspiracy detective lupin", tags: ["revenge", "deception", "mystery", "ذكاء", "انتقام", "خداع", "غموض"] },
  { domain: "combat", q: "sword battle war strategy siege kingdoms", tags: ["combat", "war", "strategy", "قتال", "حرب", "استراتيجية"] },
  { domain: "fantasy", q: "mythology legends dragon folklore knight", tags: ["fantasy", "mythology", "dragon", "فانتازيا", "أسطورة", "تنين"] },
  { domain: "scifi", q: "time travel invention future industrial", tags: ["scifi", "time", "technology", "خيال", "زمن", "تكنولوجيا"] },
  { domain: "economics", q: "merchant trade wealth empire economics", tags: ["economics", "money", "trade", "مال", "اقتصاد", "تجارة"] },
  { domain: "science", q: "optics physics logic philosophy astronomy", tags: ["science", "physics", "logic", "علم", "منطق", "فلسفة"] },
  { domain: "study", q: "detective investigation logic mystery clue", tags: ["study", "detective", "clue", "دراسة", "تحقيق", "استنتاج"] },
  { domain: "literature", q: "drama play dialogue tragedy classic novel", tags: ["drama", "dialogue", "tragedy", "دراما", "حوار", "رواية"] },
];

const ALLOWED_CORPUS_HOSTS = new Set([
  "www.gutenberg.org",
  "gutenberg.org",
  "archive.org",
  "openaccess-api.clevelandart.org",
  "collectionapi.metmuseum.org",
  "images.metmuseum.org",
  "openaccess-cdn.clevelandart.org",
]);

const MAX_CORPUS_BYTES = 15 * 1024 * 1024;

function isAllowedImageHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (h === "localhost" || h === "127.0.0.1" || h.endsWith(".local")) return false;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h)) return false;
  const exactAllowed = new Set([
    "openaccess-cdn.clevelandart.org",
    "openaccess-api.clevelandart.org",
    "archive.org",
    "covers.openlibrary.org",
    "api.openverse.org",
    "images.metmuseum.org",
    "images2.metmuseum.org",
    "collectionapi.metmuseum.org",
    "upload.wikimedia.org",
    "live.staticflickr.com",
    "iiif.wellcomecollection.org",
    "www.gutenberg.org",
  ]);
  if (exactAllowed.has(h)) return true;
  return (
    h.endsWith(".clevelandart.org") ||
    h.endsWith(".archive.org") ||
    h.endsWith(".openlibrary.org") ||
    h.endsWith(".wikimedia.org") ||
    h.endsWith(".staticflickr.com") ||
    h.endsWith(".openverse.org") ||
    h.endsWith(".metmuseum.org")
  );
}

function resolveDirectCorpusDownloadUrl(rawUrl: string): string {
  const parsed = new URL(rawUrl);
  const host = parsed.hostname.toLowerCase();
  if (parsed.protocol !== "https:" || !ALLOWED_CORPUS_HOSTS.has(host)) {
    throw new Error("HOST_NOT_ALLOWLISTED");
  }
  const pgMatch = host.includes("gutenberg.org") && parsed.pathname.match(/^\/ebooks\/(\d+)\/?$/);
  if (pgMatch) {
    const id = pgMatch[1];
    return `https://www.gutenberg.org/cache/epub/${id}/pg${id}.txt`;
  }
  return parsed.toString();
}

async function runLiveMultiDomainFetch(params: {
  genreHint?: string;
  domain?: string;
  existingUrls: Set<string>;
  maxBooks?: number;
}) {
  const { genreHint = "", domain = "", existingUrls, maxBooks = 6 } = params;
  const pickSeed = <T,>(arr: T[]): T => arr[Math.floor(Math.random() * arr.length)];
  const matchedBookTheme =
    MULTI_DOMAIN_BOOK_THEMES.find((t) => domain && t.domain === domain) ||
    pickSeed(MULTI_DOMAIN_BOOK_THEMES);
  const bookQuery = genreHint || matchedBookTheme.q;

  type DiscoveredItem = {
    title: string;
    creator: string;
    yearAndOrigin: string;
    publicationYear: string;
    licenseName: string;
    licenseUrl: string;
    sourceUrl: string;
    thumbnailUrl: string | null;
    localMediaUrl?: string | null;
    attributionNotice: string;
    assetType: "text";
    domain: string;
    sourceKind: "archive";
    tags: string[];
    excerptOrNotes: string;
    autoDiscovered: boolean;
  };

  const results: DiscoveredItem[] = [];

  const fetchJsonSafe = async (urlStr: string, timeoutMs = 9000) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const r = await fetch(urlStr, {
        signal: ctrl.signal,
        headers: { "User-Agent": "SifrStudioPublicDomainRAG/1.0" },
      });
      if (!r.ok) return null;
      return await r.json();
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  };

  const arUrl = new URL("https://archive.org/advancedsearch.php");
  const bookOrTerms =
    bookQuery
      .replace(/"/g, "")
      .split(/\s+/)
      .filter((w) => w.length >= 2)
      .slice(0, 5)
      .join(" OR ") || bookQuery.replace(/"/g, "");
  arUrl.searchParams.set("q", `mediatype:texts AND collection:gutenberg AND (${bookOrTerms})`);
  arUrl.searchParams.append("fl[]", "identifier");
  arUrl.searchParams.append("fl[]", "title");
  arUrl.searchParams.append("fl[]", "creator");
  arUrl.searchParams.append("fl[]", "year");
  arUrl.searchParams.append("fl[]", "subject");
  arUrl.searchParams.set("rows", String(Math.max(10, maxBooks * 2)));
  arUrl.searchParams.set("output", "json");
  const data = (await fetchJsonSafe(arUrl.toString())) as {
    response?: {
      docs?: {
        identifier?: string;
        title?: string;
        creator?: string | string[];
        year?: number | string;
        subject?: string | string[];
      }[];
    };
  } | null;
  const docs = (data?.response?.docs || [])
    .filter((d) => d.identifier && !existingUrls.has(`https://archive.org/details/${d.identifier}`))
    .slice(0, maxBooks);
  for (const d of docs) {
    const subjects = Array.isArray(d.subject) ? d.subject.slice(0, 4) : d.subject ? [d.subject] : [];
    const creatorStr = Array.isArray(d.creator)
      ? d.creator.slice(0, 2).join("، ")
      : String(d.creator || "مؤلف كلاسيكي");
    const link = `https://archive.org/details/${d.identifier}`;
    results.push({
      title: String(d.title || "كتاب/رواية كلاسيكية"),
      creator: creatorStr,
      yearAndOrigin: `Archive Public Domain · ${d.year || "ملك عام"}`,
      publicationYear: String(d.year || "Classic"),
      licenseName: "Public Domain (ملك عام عالمي)",
      licenseUrl: link,
      sourceUrl: link,
      thumbnailUrl: null,
      attributionNotice: "كتاب أو نص أدبي من Internet Archive (Gutenberg) — للاستلهام السردي والحواري فقط.",
      assetType: "text",
      domain: matchedBookTheme.domain,
      sourceKind: "archive",
      tags: [...matchedBookTheme.tags, ...subjects.slice(0, 3)],
      excerptOrNotes: `ثيمات وبناء درامي من النص (${subjects.join(" · ") || bookQuery}). يُستخدم في الـ RAG لتطوير السرد والحوارات فقط.`,
      autoDiscovered: true,
    });
  }

  return { results, bookQuery };
}

export function registerKnowledgeRagRoutes(deps: KnowledgeRagRouteDeps): void {
  const {
    app,
    dataDir,
    readProjectsFromStoreSync,
    writeProjectsToStoreSync,
    hasLiveStore,
    resolveProviderId,
    runStructuredProvider,
  } = deps;

  const corpusDir = path.resolve(dataDir, "rag-corpus");

  // --- OPEN METADATA DISCOVERY (TEXT & NARRATIVE PUBLIC DOMAIN BOOKS ONLY) ---
  app.get("/api/knowledge/search-open", async (req: Request, res: Response) => {
    try {
      const source = String(req.query.source || "archive");
      const q = String(req.query.q || "").trim();
      if (!q || q.length < 2) {
        return res.status(400).json({ error: "أدخل كلمة بحث من حرفين على الأقل." });
      }

      if (source === "cleveland" || source === "met") {
        return res.status(400).json({
          error: "تم إيقاف جلب الصور والمراجع البصرية — مكتبة RAG مخصصة للنصوص والسرد والحوارات فقط.",
        });
      }

      const fetchWithTimeout = async (urlStr: string, timeoutMs = 8000) => {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), timeoutMs);
        try {
          return await fetch(urlStr, {
            signal: ctrl.signal,
            headers: { "User-Agent": "SifrStudioPublicDomainRAG/1.0" },
          });
        } finally {
          clearTimeout(timer);
        }
      };

      if (source === "openlibrary") {
        const url = new URL("https://openlibrary.org/search.json");
        url.searchParams.set("q", q);
        url.searchParams.set("limit", "8");
        url.searchParams.set(
          "fields",
          "key,title,author_name,first_publish_year,subject,public_scan_b,cover_i",
        );
        const resp = await fetchWithTimeout(url.toString());
        if (!resp.ok) {
          return res.status(502).json({ error: "تعذر الوصول إلى Open Library حاليًا." });
        }
        const data = (await resp.json()) as {
          docs?: {
            key?: string;
            title?: string;
            author_name?: string[];
            first_publish_year?: number;
            subject?: string[];
            public_scan_b?: boolean;
            cover_i?: number;
          }[];
        };
        const items = (data.docs || [])
          .filter((d) => !d.first_publish_year || d.first_publish_year <= 1930 || d.public_scan_b)
          .slice(0, 8)
          .map((d) => ({
            title: String(d.title || "كتاب كلاسيكي"),
            creator: (d.author_name || []).slice(0, 2).join("، ") || "مؤلف كلاسيكي",
            yearAndOrigin: `Open Library · ${d.first_publish_year || "قديم"}`,
            publicationYear: String(d.first_publish_year || "Classic"),
            licenseName:
              d.first_publish_year && d.first_publish_year <= 1928
                ? "Public Domain (ما قبل 1928)"
                : "يتطلب التحقق من الحقوق",
            licenseUrl: d.key ? `https://openlibrary.org${d.key}` : "https://openlibrary.org/",
            sourceUrl: d.key ? `https://openlibrary.org${d.key}` : "https://openlibrary.org/",
            thumbnailUrl: d.cover_i ? `https://covers.openlibrary.org/b/id/${d.cover_i}-M.jpg` : null,
            attributionNotice:
              "فهرس كتب مفتوح — يُستخدم للاستلهام البنيوي والسردي بعد فحص حالة الملك العام في بلدك.",
            assetType: "text" as const,
            sourceKind: "openlibrary" as const,
            tags: [q.toLowerCase(), ...(d.subject || []).slice(0, 3)],
            excerptOrNotes: `ثيمات من العمل: ${(d.subject || []).slice(0, 5).join(" · ") || q}. مناسب لبناء الدوافع والعقد والصراع الدرامي.`,
          }));
        return res.json({ source: "Open Library", items });
      }

      const arUrl = new URL("https://archive.org/advancedsearch.php");
      const safeTerms =
        q
          .replace(/"/g, "")
          .split(/\s+/)
          .filter((w) => w.length >= 2)
          .slice(0, 5)
          .join(" OR ") || q.replace(/"/g, "");
      arUrl.searchParams.set("q", `mediatype:texts AND collection:gutenberg AND (${safeTerms})`);
      arUrl.searchParams.append("fl[]", "identifier");
      arUrl.searchParams.append("fl[]", "title");
      arUrl.searchParams.append("fl[]", "creator");
      arUrl.searchParams.append("fl[]", "year");
      arUrl.searchParams.append("fl[]", "subject");
      arUrl.searchParams.set("rows", "8");
      arUrl.searchParams.set("output", "json");
      const resp = await fetchWithTimeout(arUrl.toString());
      if (!resp.ok) {
        return res
          .status(502)
          .json({ error: "تعذر الوصول إلى أرشيف Internet Archive Gutenberg حاليًا." });
      }
      const data = (await resp.json()) as {
        response?: {
          docs?: {
            identifier?: string;
            title?: string;
            creator?: string | string[];
            year?: number | string;
            subject?: string | string[];
          }[];
        };
      };
      const items = (data.response?.docs || []).slice(0, 8).map((d) => {
        const subjects = Array.isArray(d.subject) ? d.subject.slice(0, 4) : d.subject ? [d.subject] : [];
        const creatorStr = Array.isArray(d.creator)
          ? d.creator.slice(0, 2).join("، ")
          : String(d.creator || "مؤلف كلاسيكي");
        const link = d.identifier ? `https://archive.org/details/${d.identifier}` : "https://archive.org/";
        return {
          title: String(d.title || "كتاب كلاسيكي"),
          creator: creatorStr,
          yearAndOrigin: `Internet Archive (Gutenberg) · ${d.year || "ملك عام"}`,
          publicationYear: String(d.year || "Classic"),
          licenseName: "Public Domain (مجموعة Gutenberg)",
          licenseUrl: link,
          sourceUrl: link,
          thumbnailUrl: d.identifier ? `https://archive.org/services/img/${d.identifier}` : null,
          attributionNotice: "كتاب في مجموعة Gutenberg عبر Internet Archive — للاستلهام السردي دون نسخ حرفي.",
          assetType: "text" as const,
          sourceKind: "archive" as const,
          tags: [q.toLowerCase(), ...subjects.slice(0, 3)],
          excerptOrNotes:
            subjects.length > 0
              ? `محاور الكتاب: ${subjects.join(" · ")}.`
              : `مرجع أدبي كلاسيكي حول "${q}".`,
        };
      });
      return res.json({ source: "Internet Archive (Project Gutenberg)", items });
    } catch (err) {
      console.error("Open discovery error:", err);
      return res.status(502).json({ error: "حدث خطأ أثناء الاتصال بدليل المصادر المفتوحة." });
    }
  });

  app.post("/api/knowledge/fetch-image", async (req: Request, res: Response) => {
    try {
      const rawUrl = String(req.body?.url || "").trim();
      if (!rawUrl) {
        return res.status(400).json({ error: "رابط الصورة مطلوب." });
      }
      let parsed: URL;
      try {
        parsed = new URL(rawUrl);
      } catch {
        return res.status(400).json({ error: "رابط الصورة غير صالح." });
      }
      if (parsed.protocol !== "https:" || !isAllowedImageHost(parsed.hostname)) {
        return res.status(403).json({
          error:
            "المضيف غير مدرج ضمن قائمة مصادر الصور المفتوحة المسموحة (Cleveland CC0 / The Met CC0 / Archive / Open Library).",
        });
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 12000);
      let imgResp: globalThis.Response;
      try {
        imgResp = await fetch(parsed.toString(), {
          signal: controller.signal,
          headers: { "User-Agent": "SifrStudioPublicDomainRAG/1.0" },
        });
      } finally {
        clearTimeout(timer);
      }

      if (!imgResp.ok) {
        return res.status(502).json({ error: "تعذر جلب الصورة من المصدر المفتوح." });
      }
      const contentType = (imgResp.headers.get("content-type") || "")
        .split(";")[0]
        .trim()
        .toLowerCase();
      if (!["image/jpeg", "image/jpg", "image/png", "image/webp", "image/gif"].includes(contentType)) {
        return res.status(415).json({ error: "الرابط لا يعيد ملف صورة مدعوم." });
      }
      const buf = Buffer.from(await imgResp.arrayBuffer());
      if (buf.byteLength === 0 || buf.byteLength > 6 * 1024 * 1024) {
        return res.status(413).json({ error: "حجم الصورة يتجاوز الحد الآمن (6MB)." });
      }
      const safeMime = contentType === "image/jpg" ? "image/jpeg" : contentType;
      return res.json({
        dataUrl: `data:${safeMime};base64,${buf.toString("base64")}`,
        originalBytes: buf.byteLength,
        mimeType: safeMime,
      });
    } catch {
      return res.status(502).json({ error: "انتهت مهلة جلب الصورة أو تعذر الاتصال بالمصدر." });
    }
  });

  app.post("/api/knowledge/auto-discover", async (req: Request, res: Response) => {
    try {
      const genreHint = String(req.body?.genreHint || "").trim();
      const domain = String(req.body?.domain || "").trim();
      const existingUrls = new Set<string>(
        Array.isArray(req.body?.existingUrls)
          ? req.body.existingUrls.map((u: unknown) => String(u || ""))
          : [],
      );

      const { results, bookQuery } = await runLiveMultiDomainFetch({
        genreHint,
        domain,
        existingUrls,
        maxBooks: 6,
      });

      return res.json({
        items: results,
        themesUsed: { text: bookQuery },
        policyNote:
          "تم الجلب من Internet Archive (مجموعة الكتب الأدبية والنصوص الدرامية فقط) — كل سجل يُضاف بحالة معلّق حتى التحقق الفعلي من المصدر والرخصة وحساب بصمة الملف.",
      });
    } catch (err) {
      console.error("Auto-discover error:", err);
      return res.status(502).json({ error: "تعذر إكمال الاكتشاف التلقائي للنصوص الآن. حاول مجددًا." });
    }
  });

  app.post("/api/knowledge/fill-rag", async (req: Request, res: Response) => {
    try {
      const existingUrls = new Set<string>(
        Array.isArray(req.body?.existingUrls)
          ? req.body.existingUrls.map((u: unknown) => String(u || ""))
          : [],
      );
      const domain = String(req.body?.domain || "").trim();
      const { results } = await runLiveMultiDomainFetch({
        domain,
        existingUrls,
        maxBooks: 8,
      });
      return res.json({
        items: results,
        downloadedImages: 0,
        booksCount: results.length,
      });
    } catch (err) {
      console.error("Fill RAG error:", err);
      return res.status(502).json({ error: "تعذر تنفيذ التعبئة النصية للـ RAG حاليًا." });
    }
  });

  app.post("/api/knowledge/download-and-verify", async (req: Request, res: Response) => {
    try {
      const rawUrl = String(req.body?.sourceUrl || "").trim();
      const rawWorkId = String(req.body?.workId || "").trim();
      if (!rawUrl) {
        return res.status(400).json({ error: "رابط المصدر مطلوب." });
      }
      let downloadUrl: string;
      try {
        downloadUrl = resolveDirectCorpusDownloadUrl(rawUrl);
      } catch {
        return res.status(400).json({
          error:
            "يُسمح بالتنزيل فقط عبر HTTPS من نطاقات المصادر المعتمدة (Gutenberg / Internet Archive / Cleveland / The Met).",
        });
      }

      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 15000);
      let resp: globalThis.Response;
      try {
        resp = await fetch(downloadUrl, {
          signal: ctrl.signal,
          redirect: "follow",
          headers: { "User-Agent": "SifrStudioAuditBot/1.0" },
        });
      } finally {
        clearTimeout(timer);
      }

      try {
        const finalParsed = new URL(resp.url);
        if (
          finalParsed.protocol !== "https:" ||
          !ALLOWED_CORPUS_HOSTS.has(finalParsed.hostname.toLowerCase())
        ) {
          return res.status(400).json({ error: "وُجّه التنزيل إلى نطاق غير مدرج في قائمة السماح." });
        }
      } catch {
        return res.status(400).json({ error: "رابط الاستجابة النهائي غير صالح." });
      }

      if (!resp.ok) {
        return res.status(502).json({ error: `فشل تنزيل الملف من المصدر (HTTP ${resp.status}).` });
      }

      const contentLen = Number(resp.headers.get("content-length") || 0);
      if (contentLen > MAX_CORPUS_BYTES) {
        return res.status(413).json({ error: "الملف يتجاوز الحد المسموح (15 ميجابايت)." });
      }

      const arrayBuf = await resp.arrayBuffer();
      if (arrayBuf.byteLength === 0) {
        return res.status(502).json({ error: "تم تنزيل ملف فارغ من المصدر." });
      }
      if (arrayBuf.byteLength > MAX_CORPUS_BYTES) {
        return res.status(413).json({ error: "الملف يتجاوز الحد المسموح (15 ميجابايت)." });
      }

      const buffer = Buffer.from(arrayBuf);
      const sha256 = crypto.createHash("sha256").update(buffer).digest("hex");
      const safeId = rawWorkId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48) || "work";
      const contentType = String(resp.headers.get("content-type") || "application/octet-stream")
        .split(";")[0]
        .trim();
      const ext = contentType.includes("text/plain")
        ? ".txt"
        : contentType.includes("html")
          ? ".html"
          : contentType.includes("pdf")
            ? ".pdf"
            : contentType.includes("json")
              ? ".json"
              : ".bin";

      fs.mkdirSync(corpusDir, { recursive: true });
      const fileName = `${safeId}-${sha256.slice(0, 12)}${ext}`;
      const targetPath = path.resolve(corpusDir, fileName);
      if (!targetPath.startsWith(corpusDir + path.sep)) {
        return res.status(400).json({ error: "مسار الحفظ غير صالح." });
      }
      fs.writeFileSync(targetPath, buffer);

      let detectedCopyrightFlag = false;
      if (ext === ".txt") {
        const head = buffer.subarray(0, 6000).toString("utf-8");
        if (/COPYRIGHTED Project Gutenberg eBook/i.test(head)) {
          detectedCopyrightFlag = true;
        }
      }

      return res.json({
        downloadUrl: resp.url,
        sha256,
        byteSize: buffer.byteLength,
        filePath: `data/rag-corpus/${fileName}`,
        contentType,
        detectedCopyrightFlag,
      });
    } catch (err) {
      console.error("Download-and-verify error:", err);
      return res.status(502).json({ error: "تعذر تنزيل الملف وحساب بصمة SHA-256 حاليًا." });
    }
  });

  // --- 6-COLLECTION HIERARCHICAL RAG ENGINE ROUTES ---
  app.get("/api/rag/status", (_req: Request, res: Response) => {
    try {
      return res.json(getRagOverviewStats([]));
    } catch (err) {
      console.error("RAG status GET error:", err);
      return res.status(500).json({ error: "تعذر قراءة حالة محرك RAG." });
    }
  });

  app.post("/api/rag/status", (req: Request, res: Response) => {
    try {
      const library = Array.isArray(req.body?.library) ? (req.body.library as KnowledgeWork[]) : [];
      return res.json(getRagOverviewStats(library));
    } catch (err) {
      console.error("RAG status error:", err);
      return res.status(500).json({ error: "تعذر قراءة حالة محرك RAG." });
    }
  });

  app.post("/api/rag/load-bge-m3", async (_req: Request, res: Response) => {
    try {
      const result = await reembedAllChunksWithBgeM3();
      return res.json(result);
    } catch (err) {
      console.error("Load bge-m3 error:", err);
      return res.status(500).json({
        error: "تعذر تحميل نموذج bge-m3 محليًا.",
        engineState: getEmbeddingEngineState(),
      });
    }
  });

  app.post("/api/rag/init-starters", async (req: Request, res: Response) => {
    try {
      const project = req.body?.project as StudioProject | undefined;
      if (!project || !project.id) {
        return res.status(400).json({ error: "بيانات المشروع مطلوبة لتهيئة مواد RAG الأولية." });
      }
      const { starterWorks, seriesResult } = await initStarterRagMaterialsForProject(project);
      return res.json({
        starterWorks,
        seriesWorks: seriesResult.seriesWorks,
        changedWorkIds: seriesResult.changedWorkIds,
        purgedChunkIds: seriesResult.purgedChunkIds,
        newChunkIds: seriesResult.newChunkIds,
        engineState: getEmbeddingEngineState(),
      });
    } catch (err) {
      console.error("RAG init starters error:", err);
      return res.status(500).json({ error: "تعذر إنشاء وتقطيع مواد RAG الأولية." });
    }
  });

  app.post("/api/rag/fetch-manhwa-pd", async (req: Request, res: Response) => {
    try {
      const library = Array.isArray(req.body?.library) ? (req.body.library as KnowledgeWork[]) : [];
      const result = await fetchAndIndexVerifiedManhwaPdLibrary(library);
      return res.json({
        ...result,
        engineState: getEmbeddingEngineState(),
      });
    } catch (err) {
      console.error("RAG fetch-manhwa-pd error:", err);
      return res.status(500).json({ error: "تعذّر تنزيل وفهرسة كتب الملك العام للمانهوا." });
    }
  });

  app.post("/api/rag/sync-series", async (req: Request, res: Response) => {
    try {
      const project = req.body?.project as StudioProject | undefined;
      if (!project || !project.id) {
        return res.status(400).json({ error: "بيانات المشروع مطلوبة لمزامنة مجموعة series." });
      }
      const result = await syncSeriesCollectionForProject(project, project.knowledgeLibrary || []);
      return res.json({
        ...result,
        engineState: getEmbeddingEngineState(),
      });
    } catch (err) {
      console.error("RAG sync series error:", err);
      return res.status(500).json({ error: "تعذر إعادة فهرسة مجموعة series." });
    }
  });

  app.post("/api/rag/full-text", (req: Request, res: Response) => {
    try {
      const work = req.body?.work as KnowledgeWork | undefined;
      if (!work || !work.id) {
        return res.status(400).json({ error: "بيانات المادة مطلوبة." });
      }
      const found = readWorkFullTextForReview(work);
      if (!found) {
        return res.status(404).json({ error: "الملف النصي المحلي غير موجود لهذه المادة بعد." });
      }
      return res.json(found);
    } catch (err) {
      console.error("RAG full-text error:", err);
      return res.status(500).json({ error: "تعذر قراءة النص الكامل للمادة." });
    }
  });

  app.post("/api/rag/approve", async (req: Request, res: Response) => {
    try {
      const work = req.body?.work as KnowledgeWork | undefined;
      const projectId = typeof req.body?.projectId === "string" ? req.body.projectId.trim() : "";
      const clientLibrary = Array.isArray(req.body?.library)
        ? (req.body.library as KnowledgeWork[])
        : [];
      const reviewerName =
        typeof req.body?.reviewerName === "string" ? req.body.reviewerName.trim() : undefined;

      if (!work || !work.id) {
        return res.status(400).json({ error: "بيانات المادة مطلوبة للاعتماد." });
      }

      const approved = await approveAndIndexWork(work, { reviewerName });
      if (!approved.ok || !approved.work) {
        return res.status(400).json({
          error: approved.error || "تعذّر اعتماد المادة.",
          blockers: approved.blockers || [],
        });
      }

      const approvedWork = approved.work;

      let storeRevision: number | undefined;
      if (projectId && hasLiveStore()) {
        try {
          const projects = readProjectsFromStoreSync();
          let touched = false;
          const nextProjects = projects.map((proj) => {
            if (proj?.id !== projectId || !Array.isArray(proj?.knowledgeLibrary)) return proj;
            touched = true;
            const exists = proj.knowledgeLibrary.some((w) => w.id === approvedWork.id);
            const mergedLib = exists
              ? proj.knowledgeLibrary.map((w) => (w.id === approvedWork.id ? approvedWork : w))
              : [approvedWork, ...proj.knowledgeLibrary];
            const nextDeletedIds = Array.isArray(proj.deletedKnowledgeWorkIds)
              ? proj.deletedKnowledgeWorkIds.filter((id) => id !== approvedWork.id)
              : undefined;
            return {
              ...proj,
              ...(nextDeletedIds ? { deletedKnowledgeWorkIds: nextDeletedIds } : {}),
              knowledgeLibrary: sanitizeAndUpgradeKnowledgeLibrary(mergedLib, nextDeletedIds),
            };
          });
          if (touched) {
            const written = writeProjectsToStoreSync(nextProjects);
            storeRevision = written.revision;
          }
        } catch (persistErr) {
          console.error("Failed persisting approved RAG work:", persistErr);
        }
      }

      const baseLibrary = clientLibrary.length > 0 ? clientLibrary : [approvedWork];
      const hasApproved = baseLibrary.some((w) => w.id === approvedWork.id);
      const nextLibrary = hasApproved
        ? baseLibrary.map((w) => (w.id === approvedWork.id ? approvedWork : w))
        : [approvedWork, ...baseLibrary];

      return res.json({
        ok: true,
        work: approvedWork,
        createdChunksCount: approved.createdChunksCount ?? 0,
        totalChunksCount: approved.totalChunksCount ?? 0,
        storeRevision,
        overview: getRagOverviewStats(nextLibrary),
      });
    } catch (err) {
      console.error("RAG approve error:", err);
      return res.status(500).json({ error: "تعذر اعتماد المادة وفهرسة مقاطعها." });
    }
  });

  app.post("/api/rag/index-text", async (req: Request, res: Response) => {
    try {
      const { workId, collection, sourceTitle, textContent, previousFilePath, projectId, work } =
        req.body || {};
      if (!workId || !collection || !sourceTitle || typeof textContent !== "string" || !textContent.trim()) {
        return res.status(400).json({ error: "المعرف والمجموعة والعنوان والنص مطلوبة." });
      }
      const indexed = await storeAndIndexTextWork({
        workId: String(workId),
        collection: collection as RagCollection,
        sourceTitle: String(sourceTitle),
        textContent,
        previousFilePath: previousFilePath ? String(previousFilePath) : null,
      });
      let storeRevision: number | undefined;
      if (
        typeof projectId === "string" &&
        projectId.trim() &&
        work &&
        typeof work === "object" &&
        (work as KnowledgeWork).id === String(workId) &&
        hasLiveStore()
      ) {
        try {
          const projects = readProjectsFromStoreSync();
          let touched = false;
          const persistedWork: KnowledgeWork = {
            ...(work as KnowledgeWork),
            collection: collection as RagCollection,
            hasFullText: true,
            filePath: indexed.filePath,
            sha256: indexed.sha256,
            byteSize: indexed.byteSize,
            chunksCount: indexed.chunks.length,
            indexedModel: indexed.indexedModel,
            indexedAt: indexed.indexedAt,
            rightsStatus: "pending",
            permissions: {
              ...(work as KnowledgeWork).permissions,
              storeFull: true,
              analyze: true,
              retrieveInGeneration: false,
            },
          };
          const nextProjects = projects.map((proj) => {
            if (proj?.id !== projectId.trim() || !Array.isArray(proj?.knowledgeLibrary)) return proj;
            touched = true;
            const mergedLib = [
              persistedWork,
              ...proj.knowledgeLibrary.filter((k) => k.id !== persistedWork.id),
            ];
            const nextDeletedIds = Array.isArray(proj.deletedKnowledgeWorkIds)
              ? proj.deletedKnowledgeWorkIds.filter((id) => id !== persistedWork.id)
              : undefined;
            return {
              ...proj,
              ...(nextDeletedIds ? { deletedKnowledgeWorkIds: nextDeletedIds } : {}),
              knowledgeLibrary: sanitizeAndUpgradeKnowledgeLibrary(mergedLib, nextDeletedIds),
            };
          });
          if (touched) {
            const written = writeProjectsToStoreSync(nextProjects);
            storeRevision = written.revision;
          }
        } catch (persistErr) {
          console.error("Failed persisting indexed RAG work:", persistErr);
        }
      }
      return res.json({
        filePath: indexed.filePath,
        sha256: indexed.sha256,
        byteSize: indexed.byteSize,
        chunksCount: indexed.chunks.length,
        purgedChunkIds: indexed.purgedChunkIds,
        indexedModel: indexed.indexedModel,
        indexedAt: indexed.indexedAt,
        storeRevision,
      });
    } catch (err) {
      console.error("RAG index-text error:", err);
      return res.status(500).json({ error: "تعذر حفظ وتقطيع النص." });
    }
  });

  app.post("/api/rag/index-pdf", async (req: Request, res: Response) => {
    try {
      const { workId, collection, sourceTitle, pdfBase64 } = req.body || {};
      if (!workId || !collection || !sourceTitle || typeof pdfBase64 !== "string" || !pdfBase64.trim()) {
        return res.status(400).json({ error: "بيانات ملف PDF مطلوبة." });
      }
      if (collection === "drawing" || collection === "color_light") {
        return res.status(400).json({
          error: "المجموعات البصرية معطلة — رفع وفهرسة PDF مخصصة للنصوص والسرد والحوارات فقط.",
        });
      }
      const cleanB64 = pdfBase64.replace(/^data:application\/pdf;base64,/, "");
      const buf = Buffer.from(cleanB64, "base64");
      if (buf.byteLength === 0 || buf.byteLength > 15 * 1024 * 1024) {
        return res.status(400).json({ error: "حجم ملف PDF غير صالح (الحد الأقصى 15 ميجابايت)." });
      }
      const pdfHash = crypto.createHash("sha256").update(buf).digest("hex");
      const extracted = await extractPdfTextWithOcrGate(buf);

      if (extracted.ocrNeedsReview) {
        return res.json({
          sha256: pdfHash,
          byteSize: buf.byteLength,
          pageCount: extracted.pageCount,
          wordsPerPage: extracted.wordsPerPage,
          ocrNeedsReview: true,
          extractionMethod: "pdf_ocr_pending",
          chunksCount: 0,
          extractedPreview: extracted.text.slice(0, 600),
          message:
            "يبدو أن هذا الكتاب مصوّر/ممسوح ضوئيًا (أقل من 30 كلمة/صفحة). تم إيقاف التقطيع والاسترجاع حتى تتم مراجعة نص OCR يدويًا.",
        });
      }

      const indexed = await storeAndIndexTextWork({
        workId: String(workId),
        collection: collection as RagCollection,
        sourceTitle: String(sourceTitle),
        textContent: extracted.text,
      });
      return res.json({
        filePath: indexed.filePath,
        sha256: indexed.sha256,
        byteSize: indexed.byteSize,
        pageCount: extracted.pageCount,
        wordsPerPage: extracted.wordsPerPage,
        ocrNeedsReview: false,
        extractionMethod: "pdf_text",
        chunksCount: indexed.chunks.length,
        indexedModel: indexed.indexedModel,
        indexedAt: indexed.indexedAt,
      });
    } catch (err) {
      console.error("RAG index-pdf error:", err);
      return res.status(500).json({ error: "تعذر استخراج النص من ملف PDF." });
    }
  });

  app.post("/api/rag/search", async (req: Request, res: Response) => {
    try {
      const library = Array.isArray(req.body?.library) ? (req.body.library as KnowledgeWork[]) : [];
      const query = String(req.body?.query || "").trim();
      const collections = Array.isArray(req.body?.collections)
        ? (req.body.collections as RagCollection[])
        : undefined;
      const autoDetectForScene = req.body?.autoDetectForScene;
      const topKPerCollection = Number(req.body?.topKPerCollection || 3);
      const includePendingForDiagnosticPreview = Boolean(req.body?.includePendingForDiagnosticPreview);

      if (!query) {
        return res.status(400).json({ error: "نص البحث مطلوب." });
      }
      const result = await searchRagCollections(library, {
        query,
        collections,
        autoDetectForScene,
        topKPerCollection,
        includePendingForDiagnosticPreview,
      });
      return res.json(result);
    } catch (err) {
      console.error("RAG search error:", err);
      return res.status(500).json({ error: "تعذر تنفيذ البحث داخل مجموعات RAG." });
    }
  });

  app.post("/api/rag/eval", async (req: Request, res: Response) => {
    try {
      const library = Array.isArray(req.body?.library) ? (req.body.library as KnowledgeWork[]) : [];
      const includePendingForDiagnosticPreview = Boolean(req.body?.includePendingForDiagnosticPreview);
      const report = await runRagEvalBenchmark(library, includePendingForDiagnosticPreview);
      return res.json(report);
    } catch (err) {
      console.error("RAG eval error:", err);
      return res.status(500).json({ error: "تعذر تشغيل اختبار الـ18 سؤالًا." });
    }
  });

  app.post("/api/rag/check-copy", (req: Request, res: Response) => {
    try {
      const generatedText = String(req.body?.generatedText || "");
      const minWords = Math.max(5, Math.min(20, Number(req.body?.minWords || 8)));
      const chunks = loadChunksIndex();
      const report = detectLongVerbatimOverlap(generatedText, chunks, minWords);
      return res.json({ ...report, checkedChunksCount: chunks.length, minWords });
    } catch (err) {
      console.error("RAG check-copy error:", err);
      return res.status(500).json({ error: "تعذر فحص التشابه والنسخ الحرفي." });
    }
  });

  app.delete("/api/rag/work/:workId", (req: Request, res: Response) => {
    try {
      const workId = String(req.params.workId || "").trim();
      const filePath = req.body?.filePath ? String(req.body.filePath) : null;
      if (!workId) return res.status(400).json({ error: "معرف المادة مطلوب." });
      const out = deleteWorkCorpusArtifacts(workId, filePath);
      return res.json(out);
    } catch (err) {
      console.error("RAG delete work error:", err);
      return res.status(500).json({ error: "تعذر حذف ملفات ومقاطع المادة." });
    }
  });

  app.post("/api/rag/delete-works", (req: Request, res: Response) => {
    try {
      const projectId = typeof req.body?.projectId === "string" ? req.body.projectId.trim() : "";
      const rawWorks = Array.isArray(req.body?.works) ? req.body.works : [];
      const works: Array<{ id: string; filePath: string | null }> = rawWorks
        .map((item: any) => ({
          id: String(item?.id || "").trim(),
          filePath: item?.filePath ? String(item.filePath) : null,
        }))
        .filter((item: { id: string; filePath: string | null }) => Boolean(item.id));

      if (works.length === 0) {
        return res.status(400).json({ error: "قائمة المواد المطلوب حذفها فارغة." });
      }

      const deleteIdSet = new Set<string>(works.map((w) => w.id));
      let storeRevision: number | undefined;
      let updatedAt: string | undefined;
      let updatedLibrary: KnowledgeWork[] = [];
      const approvedIdsInOtherProjects = new Set<string>();

      if (hasLiveStore()) {
        const projects = readProjectsFromStoreSync();
        let touched = false;
        const nextProjects = projects.map((proj) => {
          if (!proj) return proj;
          if (projectId && proj.id === projectId) {
            touched = true;
            const prevLib = Array.isArray(proj.knowledgeLibrary) ? proj.knowledgeLibrary : [];
            const nextLib = prevLib.filter((w) => !deleteIdSet.has(w.id));
            const deletedSet = new Set(proj.deletedKnowledgeWorkIds || []);
            for (const id of deleteIdSet) deletedSet.add(id);
            updatedLibrary = nextLib;
            return {
              ...proj,
              knowledgeLibrary: nextLib,
              deletedKnowledgeWorkIds: Array.from(deletedSet).slice(-200),
              updatedAt: new Date().toISOString().slice(0, 10),
            };
          }
          if (Array.isArray(proj.knowledgeLibrary)) {
            for (const kw of proj.knowledgeLibrary) {
              if (kw?.rightsStatus === "approved" && deleteIdSet.has(kw.id)) {
                approvedIdsInOtherProjects.add(kw.id);
              }
            }
          }
          return proj;
        });
        if (touched) {
          const written = writeProjectsToStoreSync(
            nextProjects,
            undefined,
            undefined,
            "rag-bulk-delete",
          );
          storeRevision = written.revision;
          updatedAt = written.updatedAt;
        }
      }

      const worksToPurgeFromDisk = works.filter(
        (w: { id: string }) => !approvedIdsInOtherProjects.has(w.id),
      );
      const corpusResult = deleteWorksCorpusArtifactsBatch(worksToPurgeFromDisk);

      return res.json({
        ok: true,
        deletedCount: works.length,
        purgedChunks: corpusResult.purgedChunks,
        deletedFiles: corpusResult.deletedFiles,
        storeRevision,
        updatedAt,
        overview: getRagOverviewStats(updatedLibrary),
      });
    } catch (err) {
      console.error("RAG bulk delete works error:", err);
      return res.status(500).json({ error: "تعذر حذف المواد المعلّقة بشكل كامل." });
    }
  });

  app.post("/api/knowledge/fuse", async (req: Request, res: Response) => {
    try {
      const rawTextSources = Array.isArray(req.body?.textSources) ? req.body.textSources : [];
      const textSources = rawTextSources.filter((s: any) => s && s.assetType !== "image");
      const customGoal = String(req.body?.customGoal || "").trim();
      const providerId = String(req.body?.providerId || "gemini-server");

      if (textSources.length === 0) {
        return res.status(400).json({
          error:
            "اختر مصدرًا نصيًا واحدًا على الأقل للدمج السردي (الصور والمراجع البصرية محظورة من الـ RAG).",
        });
      }

      const schema = {
        type: "object",
        properties: {
          title: { type: "string" },
          novelRule: { type: "string" },
          lightingRule: { type: "string" },
          chapterHook: { type: "string" },
          visualSequence: { type: "array", items: { type: "string" } },
        },
        required: ["title", "novelRule", "lightingRule", "chapterHook", "visualSequence"],
      };

      const srcDigest = textSources
        .map(
          (s: any) =>
            `[مصدر نصي: ${s.title}] ${String(s.excerptOrNotes || s.summary || "").slice(0, 260)}`,
        )
        .join("\n");

      const prompt = `ابتكر "قسمًا سرديًا وحواريًا هجينًا جديدًا" لقصة أو مانهوا عربية أصيلة يجمع بين المصادر النصية التالية دون نسخ أي عمل، وبتركيز حصري على الحبكة والصراع والحوار الدرامي (يُمنع توليد أي توجيهات للصور أو الإضاءة أو المراجع البصرية):
${srcDigest}
${customGoal ? `هدف المبدع السردي: ${customGoal}` : ""}

قواعد جودة إلزامية للدمج السردي:
- تجنّب الكرتونية والشرير الساذج: يُمنع في النبضة الثالثة أن ينفجر الخصم بغضب فج أو يعترف بخطته كاملة دفعة واحدة؛ بل يظهر تصدّع خاطف في القناع لنصف ثانية (تجمّد حركة اليد أو نظرة باردة تخلفها ابتسامة متماسكة) يتبعه تبرير دفاعي مرتبك أو زلّة متناقضة تكشف التورط دون إرادة القائل.
- اجعل لكل أسلوب (مثل الصدق مقابل القناع، أو الدهاء مقابل القوة) كلفة وثمناً متوازناً داخل الصراع.

أعد JSON عربيًا دقيقًا ومبتكرًا:
- title: اسم قسم سردي هجين مشوّق (5 إلى 10 كلمات)
- novelRule: قانون العالم/الحبكة الذي يدمج هذه المجالات في صراع ذي ثمن واضح
- lightingRule: قاعدة إيقاع الحوار والنص الضمني وتصعيد التوتر بين الشخصيات
- chapterHook: خطاف افتتاحي حواري أو سردي صادم
- visualSequence: مصفوفة من 3 نبضات سردية وحوارية متصلة (تأسيس الصراع → تصعيد التضليل → تصدّع قناع وانقلاب درامي غير كرتوني)`;

      const result = await runStructuredProvider(
        resolveProviderId(providerId),
        "أنت مؤلف درامي ومحرر سردي محترف. تمزج بين الأدب، المنطق، الاقتصاد، الجريمة، والدراما لابتكار قواعد حبكة وحوارات عربية أصيلة باللغة العربية دون أي تدخل بصري.",
        prompt,
        schema,
        "rag-fusion-narrative-v2.0",
        undefined,
      );
      return res.json({
        mode: "ai",
        fusion: result.data,
        provider: result.provider,
        model: result.model,
      });
    } catch (err) {
      console.warn("RAG fuse AI fallback:", err instanceof Error ? err.message : err);
      return res.status(503).json({
        mode: "local-fallback",
        error: "المزود الذكي غير متاح حاليًا — يمكنك حفظ الدمج السردي المحلي فورًا بدون انتظار.",
      });
    }
  });
}
