import { Copy, Download } from "lucide-react";
import { buildModelSwitchPack, triggerFileDownload } from "../../lib/promptCompiler";
import type { StoryboardPanel, StudioProject } from "../../types/studio";

export interface CompiledPromptPreview {
  structuredText: string;
  precisionPrompt?: string;
  precisionCharCount?: number;
  precisionNegative?: string;
  negativePrompt: string;
  graspUsed?: string;
  comfyWorkflowJson: string;
  openaiPayloadJson: string;
}

export interface WorkspacePromptCompilerPanelProps {
  project: StudioProject;
  selectedPanel: StoryboardPanel;
  compiledPrompt: CompiledPromptPreview;
  adapterTab: "text" | "comfy" | "openai";
  lockHash: string;
  onChangeAdapterTab: (tab: "text" | "comfy" | "openai") => void;
  onCopyText: (content: string) => void;
  onNotify: (msg: string) => void;
}

export function WorkspacePromptCompilerPanel({
  project,
  selectedPanel,
  compiledPrompt,
  adapterTab,
  lockHash,
  onChangeAdapterTab,
  onCopyText,
  onNotify,
}: WorkspacePromptCompilerPanelProps) {
  return (
    <div className="bg-sheet border border-line rounded-xl p-5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-subtle rounded-lg">
          <button
            type="button"
            onClick={() => onChangeAdapterTab("text")}
            className={`px-3 py-1 text-xs font-medium rounded cursor-pointer ${
              adapterTab === "text" ? "bg-sheet text-ink shadow-sm" : "text-muted hover:text-ink"
            }`}
          >
            المواصفة المعيارية
          </button>
          <button
            type="button"
            onClick={() => onChangeAdapterTab("comfy")}
            className={`px-3 py-1 text-xs font-medium rounded cursor-pointer ${
              adapterTab === "comfy" ? "bg-sheet text-ink shadow-sm" : "text-muted hover:text-ink"
            }`}
          >
            ComfyUI JSON
          </button>
          <button
            type="button"
            onClick={() => onChangeAdapterTab("openai")}
            className={`px-3 py-1 text-xs font-medium rounded cursor-pointer ${
              adapterTab === "openai" ? "bg-sheet text-ink shadow-sm" : "text-muted hover:text-ink"
            }`}
          >
            OpenAI Adapter
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              triggerFileDownload(
                `${project.id}-identity-pack.json`,
                buildModelSwitchPack(project),
                "application/json;charset=utf-8",
              );
              onNotify("تم تنزيل حزمة ثبات الهوية والسكربتات القابلة للنقل بين أي نموذج.");
            }}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-line-strong text-ink rounded-md hover:bg-subtle cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>حزمة ثبات الهوية</span>
          </button>
          <button
            type="button"
            onClick={() =>
              onCopyText(
                adapterTab === "text"
                  ? compiledPrompt.structuredText
                  : adapterTab === "comfy"
                    ? compiledPrompt.comfyWorkflowJson
                    : compiledPrompt.openaiPayloadJson,
              )
            }
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-line-strong text-ink rounded-md hover:bg-subtle cursor-pointer"
          >
            <Copy className="w-3.5 h-3.5" />
            <span>نسخ الوصف</span>
          </button>
        </div>
      </div>

      {lockHash && (
        <p className="text-[11px] text-muted">
          بصمة ثبات الهوية والسكربت (SHA-256):{" "}
          <span className="font-mono-tabular text-ink">{lockHash}…</span>
          {" · "}تبقى مطابقة تمامًا مهما بدّلت نموذج النص أو الصورة طالما لم تعدّل الموسوعة أو اللوحة.
        </p>
      )}

      <pre
        dir="ltr"
        className="p-4 text-[11px] leading-relaxed font-mono-tabular bg-paper border border-line rounded-lg text-ink overflow-x-auto max-h-64 whitespace-pre-wrap"
      >
        {adapterTab === "text"
          ? (selectedPanel.promptMode || "precision") !== "detailed" && compiledPrompt.precisionPrompt
            ? `[PRECISION PROMPT · ${compiledPrompt.precisionCharCount || compiledPrompt.precisionPrompt.length} chars · grasp=${compiledPrompt.graspUsed || "rest"}]\n${compiledPrompt.precisionPrompt}\n\n[ISOLATED NEGATIVE]\n${compiledPrompt.precisionNegative || compiledPrompt.negativePrompt}`
            : compiledPrompt.structuredText
          : adapterTab === "comfy"
            ? compiledPrompt.comfyWorkflowJson
            : compiledPrompt.openaiPayloadJson}
      </pre>
    </div>
  );
}
