import { compilePanelPrompt, prioritizePanelCharacters } from "./promptCompiler";
import { resolveEnvironmentAngleForPanel } from "./chapterAutoBinder";
import { shouldAttachPropImage } from "./precisionEngine";
import { matchBestPoseReferenceForPanel } from "./poseLibrary";
import type { ChapterEntry, StoryboardPanel, StudioProject } from "../types/studio";

export function resolvePanelAspectRatio(
  panel: StoryboardPanel,
  standardSize?: ChapterEntry["standardSize"],
): string {
  if (panel.panelFormat === "wide") return "16:9";
  if (panel.panelFormat === "square" || standardSize === "square-1080x1080") return "1:1";
  if (
    panel.panelFormat === "tall" ||
    panel.panelFormat === "splash" ||
    standardSize === "webtoon-tall-800x1920" ||
    standardSize === "vertical-1080x1920"
  ) {
    return "9:16";
  }
  if (standardSize === "manga-1200x1600" || panel.panelFormat === "portrait") return "3:4";
  return "2:3";
}

export interface PanelBridgeReference {
  name: string;
  kind: "character" | "environment" | "prop" | "subLandmark" | "pose";
  url: string;
}

export function buildPanelBridgeBundle(
  project: StudioProject,
  chapter: ChapterEntry,
  targetPanel: StoryboardPanel,
) {
  const compiled = compilePanelPrompt(project, targetPanel, chapter);
  const panelChars = prioritizePanelCharacters(project, targetPanel, 3);
  const panelEnv = project.environments.find((e) => e.id === targetPanel.environmentId);
  const chosenEnvAngle = resolveEnvironmentAngleForPanel(
    targetPanel.shotType,
    targetPanel.cameraAngle,
    targetPanel.blockingAxis,
    targetPanel.action,
    targetPanel.environmentAngle,
  );
  const references: PanelBridgeReference[] = [];
  for (const ch of panelChars) {
    if (ch.portraitUrl) {
      references.push({ name: ch.canonicalName, kind: "character", url: ch.portraitUrl });
    }
  }
  const envUrl = panelEnv?.referenceAngles?.[chosenEnvAngle] || panelEnv?.referenceUrl;
  if (panelEnv && envUrl) {
    references.push({ name: `${panelEnv.name}-${chosenEnvAngle}`, kind: "environment", url: envUrl });
  }
  const subLm = targetPanel.subLandmarkId
    ? panelEnv?.subLandmarks?.find((sl) => sl.id === targetPanel.subLandmarkId)
    : undefined;
  if (subLm?.referenceUrl) {
    references.push({ name: subLm.name, kind: "subLandmark", url: subLm.referenceUrl });
  }
  const matchedProp =
    (targetPanel.activePropId &&
      (project.propCards || []).find((p) => p.id === targetPanel.activePropId)) ||
    (project.propCards || []).find((p) =>
      `${targetPanel.action} ${targetPanel.handAndPropAction || ""}`
        .toLowerCase()
        .includes(p.name.toLowerCase()),
    );
  if (matchedProp?.heroImageUrl && shouldAttachPropImage(targetPanel, matchedProp)) {
    references.push({ name: matchedProp.name, kind: "prop", url: matchedProp.heroImageUrl });
  }
  const matchedPose = matchBestPoseReferenceForPanel(project, targetPanel, panelChars[0]?.id);
  if (matchedPose?.url) {
    references.push({ name: matchedPose.label || matchedPose.name, kind: "pose", url: matchedPose.url });
  }

  const panelAspectRatio = resolvePanelAspectRatio(targetPanel, chapter.standardSize);
  const usePrecision = (targetPanel.promptMode || "precision") !== "detailed";
  const prompt =
    usePrecision && compiled.precisionPrompt
      ? compiled.precisionPrompt
      : compiled.compactImagePrompt || compiled.structuredText;
  const dialogueText = (targetPanel.bubbles || [])
    .map((b) => `${b.speaker}: ${b.text}`)
    .join("\n");
  const scriptSummary = [
    `Panel #${targetPanel.orderIndex} (${targetPanel.shotType} · ${targetPanel.cameraAngle})`,
    targetPanel.action ? `Action:\n${targetPanel.action}` : "",
    targetPanel.poseDirective ? `Pose:\n${targetPanel.poseDirective}` : "",
    targetPanel.handAndPropAction ? `Hand/Prop:\n${targetPanel.handAndPropAction}` : "",
    dialogueText ? `Dialogues:\n${dialogueText}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");

  return { compiled, references, panelAspectRatio, prompt, scriptSummary };
}
