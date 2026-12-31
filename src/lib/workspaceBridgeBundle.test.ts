import assert from "node:assert/strict";
import { test } from "node:test";
import { createSeedProject } from "../data/seedProject";
import { buildPanelBridgeBundle, resolvePanelAspectRatio } from "./workspaceBridgeBundle";

test("resolvePanelAspectRatio honors explicit panelFormat and chapter standardSize", () => {
  const seed = createSeedProject();
  const basePanel = seed.chapters[0].panels[0];

  assert.equal(resolvePanelAspectRatio({ ...basePanel, panelFormat: "wide" }, "webtoon-long-800x1600"), "16:9");
  assert.equal(resolvePanelAspectRatio({ ...basePanel, panelFormat: "square" }, "webtoon-long-800x1600"), "1:1");
  assert.equal(resolvePanelAspectRatio({ ...basePanel, panelFormat: "tall" }, "webtoon-long-800x1600"), "9:16");
  assert.equal(resolvePanelAspectRatio({ ...basePanel, panelFormat: "splash" }, "webtoon-long-800x1600"), "9:16");
  assert.equal(resolvePanelAspectRatio({ ...basePanel, panelFormat: "portrait" }, "webtoon-long-800x1600"), "3:4");
  assert.equal(resolvePanelAspectRatio({ ...basePanel, panelFormat: "vertical" }, "manga-1200x1600"), "3:4");
  assert.equal(resolvePanelAspectRatio({ ...basePanel, panelFormat: "vertical" }, "square-1080x1080"), "1:1");
  assert.equal(resolvePanelAspectRatio({ ...basePanel, panelFormat: "vertical" }, "webtoon-tall-800x1920"), "9:16");
  assert.equal(resolvePanelAspectRatio({ ...basePanel, panelFormat: "vertical" }, "webtoon-long-800x1600"), "2:3");
});

test("buildPanelBridgeBundle packages prompt, aspect ratio, character/env refs, and dialogue summary", () => {
  const seed = createSeedProject();
  const chapter = seed.chapters[0];
  const panel = chapter.panels[0];

  const char0 = seed.characters[0];
  const env0 = seed.environments[0];
  const projectWithRefs = {
    ...seed,
    characters: seed.characters.map((c) =>
      c.id === char0?.id ? { ...c, portraitUrl: "https://example.com/char0.png" } : c,
    ),
    environments: seed.environments.map((e) =>
      e.id === env0?.id ? { ...e, referenceUrl: "https://example.com/env0.png" } : e,
    ),
  };

  const targetPanel = {
    ...panel,
    characterIds: char0 ? [char0.id] : [],
    environmentId: env0?.id || panel.environmentId,
    bubbles: [
      {
        id: "b1",
        kind: "speech" as const,
        speaker: char0?.canonicalName || "طارق",
        text: "التوقيت متأخر عن الرصيف.",
        xPercent: 10,
        yPercent: 10,
        widthPercent: 40,
      },
    ],
  };

  const bundle = buildPanelBridgeBundle(projectWithRefs, chapter, targetPanel);
  assert.ok(bundle.prompt.length > 0);
  assert.equal(bundle.panelAspectRatio, resolvePanelAspectRatio(targetPanel, chapter.standardSize));
  assert.ok(bundle.scriptSummary.includes(`Panel #${targetPanel.orderIndex}`));
  assert.ok(bundle.scriptSummary.includes("التوقيت متأخر عن الرصيف."));
  if (char0) {
    assert.ok(bundle.references.some((r) => r.kind === "character" && r.url === "https://example.com/char0.png"));
  }
  if (env0) {
    assert.ok(bundle.references.some((r) => r.kind === "environment" && r.url === "https://example.com/env0.png"));
  }
});
