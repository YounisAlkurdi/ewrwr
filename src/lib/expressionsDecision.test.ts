import test from "node:test";
import assert from "node:assert/strict";
import { createSeedProject } from "../data/seedProject";
import { evaluateCharacterExpressionsNeed } from "./expressionsDecision";
import { buildMediaManifestFromProjects } from "../../server/mediaStoreHygiene";

test("evaluateCharacterExpressionsNeed approves lead/emotional characters and skips minor extras", () => {
  const proj = createSeedProject();
  const ch1 = proj.chapters.find((c) => c.number === 1)!;
  const lead = { ...proj.characters[0], portraitUrl: "/api/media/lead.png", expressionsSheetUrl: null };
  const leadDecision = evaluateCharacterExpressionsNeed(ch1, lead);
  assert.equal(leadDecision.needed, true, "Lead character should merit a 6-expression sheet");

  const alreadyHasSheet = { ...lead, expressionsSheetUrl: "/api/media/lead-expr.png" };
  assert.equal(evaluateCharacterExpressionsNeed(ch1, alreadyHasSheet).needed, false);

  const minorExtra = {
    ...lead,
    id: "extra-1",
    canonicalName: "عابر سبيل",
    role: "شخصية عابرة هامشية",
    externalGoal: "المرور فقط",
    expressionsSheetUrl: null,
    sheetLayout: "turnaround-4" as const,
  };
  const extraDecision = evaluateCharacterExpressionsNeed(ch1, minorExtra);
  assert.equal(extraDecision.needed, false, "Minor extra should skip expressions sheet to save quota");
});

test("buildMediaManifestFromProjects indexes dedicated character-expressions assets", () => {
  const proj = createSeedProject();
  const withExpr = {
    ...proj,
    characters: proj.characters.map((c, idx) =>
      idx === 0
        ? {
            ...c,
            portraitUrl: "/api/media/aaaaaaaaaaaaaaaaaaaaaaaa.png",
            expressionsSheetUrl: "/api/media/bbbbbbbbbbbbbbbbbbbbbbbb.png",
          }
        : c,
    ),
  };
  const entries = buildMediaManifestFromProjects([withExpr]);
  const exprEntry = entries.find((e) => e.kind === "character-expressions");
  assert.ok(exprEntry, "Expected character-expressions entry in media manifest");
  assert.equal(exprEntry.filename, "bbbbbbbbbbbbbbbbbbbbbbbb.png");
  assert.equal(exprEntry.entityId, withExpr.characters[0].id);
});
