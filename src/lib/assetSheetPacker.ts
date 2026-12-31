import type { AssetRefCategory, SubLandmarkRef } from "../types/studio";

export type PackedSheetLayout = "1x1" | "1x2" | "1x3" | "2x2";

export interface PackedAssetItem {
  id: string;
  envId: string;
  name: string;
  category: AssetRefCategory;
  englishDesc: string;
  slotIndex: number;
}

export interface PackedReferenceSheetPlan {
  sheetGroupId: string;
  category: AssetRefCategory;
  layout: PackedSheetLayout;
  aspectRatio: "1:1" | "9:16" | "4:3";
  recommendedSize: "1024x1024" | "896x1536" | "1024x768";
  itemCount: 1 | 2 | 3 | 4;
  items: PackedAssetItem[];
  promptEn: string;
}

const ARABIC_CHAR_RE = /[\u0600-\u06FF]/;

function hasUsableEnglishCue(text: string | undefined): boolean {
  if (!text) return false;
  const trimmed = text.trim();
  if (!trimmed || ARABIC_CHAR_RE.test(trimmed)) return false;
  return /[a-zA-Z]{3,}/.test(trimmed);
}

function defaultCategoryDescriptorEn(category: AssetRefCategory): string {
  switch (category) {
    case "prop":
      return "single distinct story prop object, clear silhouette and materials";
    case "vehicle":
      return "single detailed vehicle study, clean side three-quarter angle";
    case "physical-barrier":
      return "architectural physical divider or gate detail study";
    case "light-source":
      return "single distinct practical light source fixture study (lamp, lantern, streetlamp, or screen glow)";
    case "side-landmark":
    default:
      return "architectural side-landmark scene detail study, consistent perspective";
  }
}

/**
 * Returns pixel dimensions that match the planned sheet aspect ratio
 * so 1x2 / 1x3 vertical stacks and 2x2 quad grids never distort proportions.
 */
export function computePackedSheetSize(
  layout: PackedSheetLayout,
  aspectRatio: PackedReferenceSheetPlan["aspectRatio"],
): PackedReferenceSheetPlan["recommendedSize"] {
  if (layout === "2x2" || aspectRatio === "1:1") return "1024x1024";
  if (layout === "1x1" && aspectRatio === "4:3") return "1024x768";
  return "896x1536";
}

function buildPlansFromBucket(
  bucket: Array<{
    id: string;
    envId: string;
    name: string;
    category: AssetRefCategory;
    englishDesc: string;
  }>,
  category: AssetRefCategory,
  styleCueEn: string,
  batchOffset: number,
  options?: { isPropStudio?: boolean },
): PackedReferenceSheetPlan[] {
  const plans: PackedReferenceSheetPlan[] = [];
  const isPropStudio = Boolean(options?.isPropStudio || category === "prop");
  // Avoid cramped 1x3 stacks for wide side-landmarks/architecture; cap at 4 (2x2) or split cleanly
  const maxPerSheet = category === "side-landmark" || category === "vehicle" ? 4 : 4;

  for (let i = 0; i < bucket.length; i += maxPerSheet) {
    const chunk = bucket.slice(i, i + maxPerSheet);
    const count = Math.min(4, Math.max(1, chunk.length)) as 1 | 2 | 3 | 4;
    const layout: PackedSheetLayout =
      count === 1 ? "1x1" : count === 2 ? "1x2" : count === 3 ? "1x3" : "2x2";
    const aspectRatio: PackedReferenceSheetPlan["aspectRatio"] =
      count === 4
        ? "1:1"
        : count === 1
          ? isPropStudio
            ? "1:1"
            : "4:3"
          : "9:16";
    const recommendedSize = isPropStudio && count === 1
      ? "1024x1024"
      : computePackedSheetSize(layout, aspectRatio);

    const sheetIndex = batchOffset + Math.floor(i / maxPerSheet) + 1;
    const sheetGroupId = `sheet-${category}-${Date.now().toString(36)}-${sheetIndex}`;

    const items: PackedAssetItem[] = chunk.map((it, slotIndex) => ({
      ...it,
      slotIndex,
    }));

    const layoutHeader =
      layout === "1x1"
        ? isPropStudio
          ? "SINGLE ISOLATED OBJECT PROP REFERENCE FRAME on plain pure solid #FFFFFF white background."
          : "SINGLE CLEAN REFERENCE FRAME."
        : layout === "1x2"
          ? "VERTICAL 2-PANEL REFERENCE SHEET (top and bottom halves) separated by a crisp thick pure solid #FFFFFF white horizontal divider band (at least 6% height)."
          : layout === "1x3"
            ? "VERTICAL 3-PANEL REFERENCE SHEET (top, middle, bottom thirds) separated by crisp thick pure solid #FFFFFF white horizontal divider bands (at least 6% height each)."
            : "STRICT 2x2 QUAD GRID REFERENCE SHEET (4 equal independent quadrants: top-left, top-right, bottom-left, bottom-right) separated by crisp thick pure solid #FFFFFF white horizontal AND vertical cross divider bands (at least 6% thickness).";

    const slotDescriptions = items
      .map((it, idx) => {
        const slotName =
          layout === "1x1"
            ? "FRAME"
            : layout === "1x2"
              ? idx === 0
                ? "TOP PANEL"
                : "BOTTOM PANEL"
              : layout === "1x3"
                ? idx === 0
                  ? "TOP PANEL"
                  : idx === 1
                    ? "MIDDLE PANEL"
                    : "BOTTOM PANEL"
                : ["TOP-LEFT QUADRANT", "TOP-RIGHT QUADRANT", "BOTTOM-LEFT QUADRANT", "BOTTOM-RIGHT QUADRANT"][idx];
        return `${slotName}: ${it.englishDesc}`;
      })
      .join("\n");

    const footerRules = isPropStudio
      ? "Every quadrant contains EXACTLY ONE isolated object centered on plain pure solid #FFFFFF white background. Consistent ink lineweight and 2-step cel shading across every panel. ZERO hands, ZERO fingers, ZERO people, ZERO characters, ZERO text, ZERO labels, ZERO numbers, ZERO watermarks."
      : "Consistent color palette, lighting logic, and crisp linework across every panel. Keep each quadrant self-contained with NO bleeding across white dividers. ZERO people, ZERO characters, ZERO text, ZERO labels, ZERO numbers, ZERO watermarks, ZERO speech bubbles.";

    const promptEn = [styleCueEn, layoutHeader, slotDescriptions, footerRules].join("\n\n");

    plans.push({
      sheetGroupId,
      category,
      layout,
      aspectRatio,
      recommendedSize,
      itemCount: count,
      items,
      promptEn,
    });
  }

  return plans;
}

/**
 * Dynamically groups missing side-landmarks, physical barriers, vehicles, and props
 * strictly by category/scale into optimal 1–4 item reference sheets (1x1, 1x2, 1x3, or 2x2 quad)
 * so unrelated scales never collide inside the same generated sheet.
 */
export function packAssetsIntoDynamicSheets(
  entries: Array<{ envId: string; subLandmark: SubLandmarkRef }>,
  styleCueEn = "Clean modern Korean manhwa / webtoon cel-shaded ink art style",
): PackedReferenceSheetPlan[] {
  if (!entries.length) return [];

  const buckets = new Map<
    AssetRefCategory,
    Array<{ id: string; envId: string; name: string; category: AssetRefCategory; englishDesc: string }>
  >();

  for (const e of entries) {
    const category = (e.subLandmark.category || "side-landmark") as AssetRefCategory;
    const rawEn = e.subLandmark.englishDesc || e.subLandmark.descriptionEn;
    const englishDesc = hasUsableEnglishCue(rawEn)
      ? rawEn!.trim()
      : defaultCategoryDescriptorEn(category);
    const list = buckets.get(category) || [];
    list.push({
      envId: e.envId,
      id: e.subLandmark.id,
      name: e.subLandmark.name,
      category,
      englishDesc,
    });
    buckets.set(category, list);
  }

  const orderedCategories: AssetRefCategory[] = [
    "side-landmark",
    "physical-barrier",
    "vehicle",
    "light-source",
    "prop",
  ];
  const allPlans: PackedReferenceSheetPlan[] = [];
  for (const cat of orderedCategories) {
    const bucket = buckets.get(cat);
    if (!bucket || bucket.length === 0) continue;
    allPlans.push(
      ...buildPlansFromBucket(bucket, cat, styleCueEn, allPlans.length, {
        isPropStudio: cat === "prop" || cat === "light-source",
      }),
    );
  }
  return allPlans;
}

/**
 * Packs missing hero story prop cards into isolated studio reference sheets (1x1 / 1x2 / 1x3 / 2x2)
 * on pure solid #FFFFFF backgrounds so up to 4 props generate in a single consistent image call.
 */
export function packPropsIntoDynamicSheets(
  props: Array<{ id: string; name: string; englishDesc: string }>,
  styleCueEn = "Clean modern Korean manhwa / webtoon cel-shaded ink art style",
): PackedReferenceSheetPlan[] {
  if (!props.length) return [];
  const bucket = props.map((pr) => ({
    id: pr.id,
    envId: "props",
    name: pr.name,
    category: "prop" as AssetRefCategory,
    englishDesc: hasUsableEnglishCue(pr.englishDesc)
      ? pr.englishDesc.trim()
      : defaultCategoryDescriptorEn("prop"),
  }));
  return buildPlansFromBucket(bucket, "prop", styleCueEn, 0, { isPropStudio: true });
}
