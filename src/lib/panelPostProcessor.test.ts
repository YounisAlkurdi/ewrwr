import test from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { crispUpscaleForWebtoon, splitVerticalThreePanelStrip } from "../../server/panelPostProcessor";
import {
  buildContinuationBeatsDraft,
  buildThreePanelSequencePrompt,
  pickSequenceCandidatePanels,
} from "./panelStripPrompt";
import { containsArabicScript } from "./promptHygiene";
import { createSeedProject } from "../data/seedProject";

test("splitVerticalThreePanelStrip slices a 3-tier white-gutter strip into 3 crisp 800px frames", async () => {
  const width = 480;
  const height = 900;
  const channels = 3;
  const raw = Buffer.alloc(width * height * channels);

  // Paint 3 colored panels separated by solid pure white (#FFFFFF) gutters around y=285..315 and y=585..615
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * channels;
      const inGutter = (y >= 285 && y <= 315) || (y >= 585 && y <= 615);
      if (inGutter) {
        raw[idx] = 255;
        raw[idx + 1] = 255;
        raw[idx + 2] = 255;
      } else if (y < 285) {
        raw[idx] = 35;
        raw[idx + 1] = 75;
        raw[idx + 2] = 140;
      } else if (y < 585) {
        raw[idx] = 140;
        raw[idx + 1] = 55;
        raw[idx + 2] = 45;
      } else {
        raw[idx] = 40;
        raw[idx + 1] = 125;
        raw[idx + 2] = 75;
      }
    }
  }

  const syntheticStrip = await sharp(raw, { raw: { width, height, channels } }).png().toBuffer();
  const res = await splitVerticalThreePanelStrip(syntheticStrip, 3, 800);

  assert.equal(res.strategy, "gutter-detected");
  assert.equal(res.frames.length, 3);
  assert.equal(res.dimensions.length, 3);
  for (const dim of res.dimensions) {
    assert.equal(dim.width, 800);
    assert.ok(dim.height > 300, "Upscaled slice height should scale proportionally to 800px width");
  }

  // Verify crispUpscaleForWebtoon produces valid sharp output with Naver tone finish
  const up = await crispUpscaleForWebtoon(res.frames[0], {
    targetWidth: 800,
    inkFinish: "naver-cool",
    format: "jpeg",
  });
  const meta = await sharp(up.buffer).metadata();
  assert.equal(meta.width, 800);
  assert.equal(up.mimeType, "image/jpeg");
});

test("buildThreePanelSequencePrompt compiles 100% pure English and buildContinuationBeatsDraft adds 2 reaction beats", () => {
  const proj = createSeedProject();
  const ch = proj.chapters[0];
  const anchor = ch.panels[0];

  const added = buildContinuationBeatsDraft(anchor, 2);
  assert.equal(added.length, 2);
  assert.equal(added[0].environmentId, anchor.environmentId);
  assert.equal(added[0].imageUrl, null);
  assert.equal(containsArabicScript(added[0].englishVisualPrompt), false);

  const testCh = {
    ...ch,
    panels: [anchor, ...added],
  };
  const picked = pickSequenceCandidatePanels(testCh, anchor.id, 3);
  assert.equal(picked.length, 3);

  const compiled = buildThreePanelSequencePrompt(proj, testCh, picked);
  assert.equal(compiled.panelCount, 3);
  assert.equal(containsArabicScript(compiled.fullPrompt), false);
  assert.equal(containsArabicScript(compiled.compactPrompt), false);
  assert.ok(compiled.fullPrompt.includes("TOP PANEL (FRAME 1)"));
  assert.ok(compiled.fullPrompt.includes("MIDDLE PANEL (FRAME 2)"));
  assert.ok(compiled.fullPrompt.includes("BOTTOM PANEL (FRAME 3)"));
  assert.ok(compiled.fullPrompt.includes("STRICT 2D KOREAN ANIME MANHWA STYLE"));
  assert.ok(compiled.negativePrompt.includes("semi-realistic"));
  assert.ok(compiled.negativePrompt.includes("3D volumetric render"));
});

test("splitVerticalThreePanelStrip defaults to 1440px crisp upscale width and supports 2-panel high-res strips", async () => {
  const width = 480;
  const height = 900;
  const channels = 3;
  const raw = Buffer.alloc(width * height * channels);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * channels;
      const inGutter = (y >= 285 && y <= 315) || (y >= 585 && y <= 615);
      raw[idx] = inGutter ? 255 : 40;
      raw[idx + 1] = inGutter ? 255 : 90;
      raw[idx + 2] = inGutter ? 255 : 150;
    }
  }
  const syntheticStrip = await sharp(raw, { raw: { width, height, channels } }).png().toBuffer();
  const res = await splitVerticalThreePanelStrip(syntheticStrip, 3);
  assert.equal(res.frames.length, 3);
  assert.equal(res.dimensions[0].width, 1440);

  const twoPanelHeight = 640;
  const raw2 = Buffer.alloc(width * twoPanelHeight * channels);
  for (let y = 0; y < twoPanelHeight; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * channels;
      const inGutter = y >= 305 && y <= 335;
      raw2[idx] = inGutter ? 255 : 30;
      raw2[idx + 1] = inGutter ? 255 : 80;
      raw2[idx + 2] = inGutter ? 255 : 135;
    }
  }
  const strip2 = await sharp(raw2, { raw: { width, height: twoPanelHeight, channels } }).png().toBuffer();
  const res2 = await splitVerticalThreePanelStrip(strip2, 2);
  assert.equal(res2.frames.length, 2);
  assert.equal(res2.dimensions[0].width, 1440);
});
