import assert from "node:assert/strict";
import test from "node:test";
import {
  buildMediaIdFromFilename,
  buildMediaManifestFromProjects,
  mergeMediaManifestEntries,
  queryMediaManifestEntries,
} from "../../server/mediaStoreHygiene";
import { createSeedProject } from "../data/seedProject";
import { compileCharacterSheetPrompt } from "./chapterAutoBinder";

test("media manifest extracts deterministic IDs across projects, characters, landmarks, and panels", () => {
  const fChar = "111111111111111111111111.png";
  const fLand = "222222222222222222222222.jpg";
  const fPanel = "333333333333333333333333.webp";
  const projects = [
    {
      id: "proj-alpha",
      title: "Alpha",
      characters: [{ id: "c-1", canonicalName: "طارق", portraitUrl: `/api/media/${fChar}` }],
      environments: [
        {
          id: "e-1",
          name: "المحطة",
          subLandmarks: [{ id: "sl-1", name: "الرصيف الرابع", referenceUrl: `/api/media/${fLand}` }],
        },
      ],
      chapters: [
        {
          id: "ch-1",
          title: "الفصل 1",
          panels: [{ id: "p-1", order: 1, imageUrl: `/api/media/${fPanel}` }],
        },
      ],
    },
  ];

  const entries = buildMediaManifestFromProjects(projects, "2026-12-28T00:00:00.000Z");
  assert.equal(entries.length, 3);
  assert.equal(buildMediaIdFromFilename(fChar), "img_111111111111111111111111");

  const byChar = queryMediaManifestEntries(entries, { projectId: "proj-alpha", entityId: "c-1" });
  assert.equal(byChar.length, 1);
  assert.equal(byChar[0].kind, "character-portrait");
  assert.equal(byChar[0].id, "img_111111111111111111111111");

  const byLand = queryMediaManifestEntries(entries, { kind: "sublandmark-ref" });
  assert.equal(byLand.length, 1);
  assert.equal(byLand[0].entityId, "sl-1");

  const byPanel = queryMediaManifestEntries(entries, { chapterId: "ch-1", panelId: "p-1" });
  assert.equal(byPanel.length, 1);
  assert.equal(byPanel[0].id, "img_333333333333333333333333");

  const merged = mergeMediaManifestEntries(entries, [
    {
      id: "img_444444444444444444444444",
      filename: "444444444444444444444444.png",
      url: "/api/media/444444444444444444444444.png",
      projectId: "proj-alpha",
      kind: "bridge-output",
      chapterId: "ch-1",
      panelId: "p-2",
      updatedAt: "2026-12-28T00:01:00.000Z",
    },
    entries[0],
  ]);
  assert.equal(merged.length, 4);
});

test("compileCharacterSheetPrompt supports dedicated 6-expression sheet layout for humans and non-humans", () => {
  const proj = createSeedProject();
  const humanChar = proj.characters[0];
  assert.ok(humanChar);
  const humanSheet = compileCharacterSheetPrompt(proj, humanChar, 1, "expressions-sheet");
  assert.equal(humanSheet.layout, "expressions-sheet");
  assert.ok(humanSheet.prompt.includes("6-EXPRESSION"));
  assert.ok(humanSheet.compactPrompt.includes("3x2 grid of 6 expressions"));

  const dragonChar = {
    ...humanChar,
    id: "dragon-1",
    canonicalName: "تنين الرماد",
    entityType: "dragon" as const,
  };
  const dragonSheet = compileCharacterSheetPrompt(proj, dragonChar, 1, "expressions-sheet");
  assert.equal(dragonSheet.layout, "expressions-sheet");
  assert.ok(dragonSheet.prompt.includes("NON-HUMAN DRAGON 6-EXPRESSION"));
  assert.ok(dragonSheet.prompt.includes("ZERO humans anywhere"));
});
