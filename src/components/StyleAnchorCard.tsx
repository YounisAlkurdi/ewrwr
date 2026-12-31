import { ImagePlus, Loader2, Maximize2, Palette, Trash2, Upload } from "lucide-react";
import { useState } from "react";
import type { StudioProject } from "../types/studio";
import { SafeImage } from "./SafeImage";

interface StyleAnchorCardProps {
  project: StudioProject;
  compact?: boolean;
  onUpdateProject: (updater: (prev: StudioProject) => StudioProject) => void;
  onNotify: (msg: string, isError?: boolean) => void;
  onZoomSheet?: (sheet: { url: string; title: string }) => void;
}

function resolveImageAdapter(providerId?: string): string {
  if (!providerId || providerId === "gemini-image") return "gemini-image";
  if (providerId === "cloudflare-ai") return "cloudflare-ai";
  if (providerId === "pollinations-free") return "pollinations-free";
  if (providerId === "a1111-webui") return "a1111-webui";
  if (providerId === "custom-image") return "openai-compatible";
  return "comfyui";
}

function compressImageFileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("تعذّر قراءة الصورة."));
    reader.onload = () => {
      const rawUrl = typeof reader.result === "string" ? reader.result : "";
      if (!rawUrl) {
        reject(new Error("ملف الصورة فارغ."));
        return;
      }
      if (typeof Image === "undefined" || typeof document === "undefined") {
        resolve(rawUrl);
        return;
      }
      const img = new Image();
      img.onerror = () => resolve(rawUrl);
      img.onload = () => {
        const maxSide = 1024;
        let w = img.naturalWidth || maxSide;
        let h = img.naturalHeight || maxSide;
        if (w > maxSide || h > maxSide) {
          const scale = maxSide / Math.max(w, h);
          w = Math.max(1, Math.round(w * scale));
          h = Math.max(1, Math.round(h * scale));
        }
        try {
          const canvas = document.createElement("canvas");
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext("2d");
          if (!ctx) {
            resolve(rawUrl);
            return;
          }
          ctx.drawImage(img, 0, 0, w, h);
          const out = canvas.toDataURL("image/webp", 0.84);
          resolve(out.startsWith("data:image/webp") ? out : rawUrl);
        } catch {
          resolve(rawUrl);
        }
      };
      img.src = rawUrl;
    };
    reader.readAsDataURL(file);
  });
}

export function StyleAnchorCard({
  project,
  compact = false,
  onUpdateProject,
  onNotify,
  onZoomSheet,
}: StyleAnchorCardProps) {
  const [generating, setGenerating] = useState(false);
  const [uploading, setUploading] = useState(false);
  const anchorUrl = project.artStyleReferenceUrl || null;

  const handleUpload = async (file?: File | null) => {
    if (!file) return;
    setUploading(true);
    try {
      const dataUrl = await compressImageFileToDataUrl(file);
      onUpdateProject((prev) => ({
        ...prev,
        artStyleReferenceUrl: dataUrl,
        updatedAt: new Date().toISOString().slice(0, 10),
      }));
      onNotify("تم تثبيت صورة مرجع الأسلوب والألوان (تُحقن تلقائيًا في كل لوحة عبر الـ API وجسر المتصفح).");
    } catch {
      onNotify("تعذّر تحميل صورة مرجع الأسلوب.", true);
    } finally {
      setUploading(false);
    }
  };

  const handleGenerateAnchor = async () => {
    setGenerating(true);
    try {
      const palette = project.styleProfile.colorPaletteDesc || "cohesive moody slate-blue shadows with warm amber practical highlights";
      const linework = project.styleProfile.lineworkAndTone || "crisp tapered ink lineart and 2-step cel shading";
      const envHint = project.environments[0]?.englishDesc || project.environments[0]?.name || "atmospheric architectural hall";
      const genreHint = [project.discovery.primaryGenre, project.discovery.tone].filter(Boolean).join(", ");
      const prompt = [
        "Cinematic manhwa MASTER STYLE & COLOR-KEY ANCHOR FRAME (empty architectural mood shot, zero people, zero characters, zero text, zero speech bubbles)",
        `GENRE & MOOD: ${genreHint || "dramatic mystery manhwa"}`,
        `LINEART & SHADING: ${linework}`,
        `COLOR PALETTE LOCK: ${palette}`,
        `SCENE SETTING CUE: ${envHint}`,
        "Strong atmospheric depth, wet reflective surfaces or crisp shadow planes, clear foreground/midground/background value separation, consistent filmic lighting temperature, borderless full-bleed 9:16 vertical composition",
      ].join(". ");

      const res = await fetch("/api/providers/image-preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          adapter: resolveImageAdapter(project.selectedImageProviderId),
          modelOverride: project.selectedImageModel || undefined,
          prompt,
          compactPrompt: `manhwa color-key mood anchor background, ${linework}, ${palette}, atmospheric lighting, zero people, zero text`,
          negativePrompt: [
            project.styleProfile.negativeGlobal || "",
            "people, characters, faces, text, letters, numbers, speech bubbles, watermark, comic panel borders, collage",
          ]
            .filter(Boolean)
            .join(", "),
          aspectRatio: "9:16",
          size: "768x1344",
          strictReferenceLock: false,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { imageUrl?: string; error?: string };
      if (!res.ok || !json.imageUrl) {
        onNotify(
          json.error || "تعذّر توليد لوحة مرجع الأسلوب — يمكنك رفع أي صورة إخراج مفضّلة يدويًا.",
          true,
        );
        return;
      }
      onUpdateProject((prev) => ({
        ...prev,
        artStyleReferenceUrl: String(json.imageUrl),
        updatedAt: new Date().toISOString().slice(0, 10),
      }));
      onNotify("تم توليد وتثبيت مرجع الأسلوب والألوان للعمل والموسم بنجاح.");
    } catch {
      onNotify("تعذّر الاتصال بخادم الصور لتوليد مرجع الأسلوب.", true);
    } finally {
      setGenerating(false);
    }
  };

  const handleClear = () => {
    onUpdateProject((prev) => ({
      ...prev,
      artStyleReferenceUrl: null,
      updatedAt: new Date().toISOString().slice(0, 10),
    }));
    onNotify("أُزيل مرجع الأسلوب البصري.");
  };

  return (
    <div
      className={`rounded-xl border ${
        anchorUrl ? "border-accent/40 bg-accent/5" : "border-line bg-paper"
      } ${compact ? "p-3.5" : "p-4"} flex flex-col sm:flex-row items-start sm:items-center gap-4`}
    >
      <div
        className={`relative shrink-0 rounded-lg overflow-hidden border border-line bg-subtle flex items-center justify-center ${
          compact ? "w-20 h-28" : "w-28 h-40"
        }`}
      >
        {anchorUrl ? (
          <>
            <SafeImage
              src={anchorUrl}
              alt="مرجع الأسلوب والألوان للعمل"
              className="w-full h-full object-cover"
            />
            {onZoomSheet && (
              <button
                type="button"
                onClick={() => onZoomSheet({ url: anchorUrl, title: "مرجع الأسلوب والألوان (Style & Color-Key)" })}
                title="تكبير المرجع"
                className="absolute bottom-1 left-1 p-1 rounded bg-black/65 text-white hover:bg-black/85 cursor-pointer"
              >
                <Maximize2 className="w-3 h-3" />
              </button>
            )}
          </>
        ) : (
          <div className="flex flex-col items-center justify-center gap-1 text-muted p-2 text-center">
            <Palette className="w-5 h-5 opacity-70" />
            <span className="text-[10px] leading-tight">بلا صورة مرجعية بعد</span>
          </div>
        )}
      </div>

      <div className="flex-1 min-w-0 space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-xs font-semibold text-ink">
            مرجع الأسلوب والألوان والإخراج (Style &amp; Color-Key Anchor)
          </h3>
          <span
            className={`text-[10px] font-medium ${
              anchorUrl ? "text-emerald-700 dark:text-emerald-400" : "text-amber-700 dark:text-amber-400"
            }`}
          >
            {anchorUrl ? "مفعّل ومُحقن تلقائيًا" : "موصى به لتثبيت ألوان الجسر"}
          </span>
        </div>
        <p className="text-[11px] text-muted leading-relaxed">
          ارفع لقطة إخراج واحدة تمثّل جو القصة وألوانها وإضاءتها (بدون شخصيات) — تُرفق تلقائيًا كمرجع أول في
          توليد الصور عبر الـ API وجسر المتصفح حتى لا يتغيّر تون المكان أو الخطوط بين الفصول.
        </p>
        <div className="flex flex-wrap items-center gap-2 pt-0.5">
          <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-sheet border border-line-strong text-xs font-medium text-ink hover:border-accent cursor-pointer whitespace-nowrap">
            {uploading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5 text-accent" />}
            <span>{anchorUrl ? "استبدال بصورة إخراج" : "رفع صورة مرجعية"}</span>
            <input
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                void handleUpload(e.target.files?.[0]);
                e.currentTarget.value = "";
              }}
            />
          </label>
          <button
            type="button"
            disabled={generating}
            onClick={() => void handleGenerateAnchor()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-accent text-white dark:text-slate-950 text-xs font-medium hover:bg-accent-hover disabled:opacity-50 cursor-pointer whitespace-nowrap"
          >
            {generating ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ImagePlus className="w-3.5 h-3.5" />}
            <span>{anchorUrl ? "إعادة توليد الإخراج" : "توليد مرجع ألوان تلقائي"}</span>
          </button>
          {anchorUrl && (
            <button
              type="button"
              onClick={handleClear}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-line text-xs text-muted hover:text-rose-600 hover:border-rose-300 cursor-pointer whitespace-nowrap"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>إزالة</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
