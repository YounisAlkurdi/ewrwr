import assert from "node:assert/strict";
import test from "node:test";
import {
  applyMissingBubbleEnglishMap,
  detectTextDirection,
  getBubbleDirection,
  getBubbleDisplayText,
} from "./bilingualBubbles";

test("getBubbleDisplayText switches cleanly between ar, en, and both modes", () => {
  const bubble = {
    text: "ثلاث سنوات وأنت تصفونني بـ«صفر رنين»…",
    textEn: "Three years calling me 'Zero-Resonance'…",
  };

  const arView = getBubbleDisplayText(bubble, "ar");
  assert.equal(arView.primary, bubble.text);
  assert.equal(arView.secondary, undefined);
  assert.equal(arView.dir, "rtl");

  const enView = getBubbleDisplayText(bubble, "en");
  assert.equal(enView.primary, bubble.textEn);
  assert.equal(enView.secondary, undefined);
  assert.equal(enView.dir, "ltr");

  const bothView = getBubbleDisplayText(bubble, "both");
  assert.equal(bothView.primary, bubble.text);
  assert.equal(bothView.secondary, bubble.textEn);
  assert.equal(bothView.dir, "rtl");
});

test("getBubbleDirection selects ltr for English mode and preserves Arabic rtl fallback when textEn is missing", () => {
  assert.equal(detectTextDirection("Watch closely now!"), "ltr");
  assert.equal(
    getBubbleDirection({ text: "شاهدوا الآن!", textEn: "" }, "en"),
    "rtl",
  );
  assert.equal(
    getBubbleDirection({ text: "شاهدوا الآن!", textEn: "Watch closely now!" }, "en"),
    "ltr",
  );
});

test("applyMissingBubbleEnglishMap backfills missing textEn without overwriting custom edits", () => {
  const chapters = [
    {
      id: "ch-1",
      panels: [
        {
          id: "pan-1",
          bubbles: [
            { id: "bub-1-1", text: "نص عربي", textEn: "" },
            { id: "bub-1-2", text: "حوار", textEn: "Custom User English" },
          ],
        },
      ],
    },
  ];
  const { chapters: next, updatedCount } = applyMissingBubbleEnglishMap(chapters, {
    "bub-1-1": "Default English",
    "bub-1-2": "Should Not Overwrite",
  });

  assert.equal(updatedCount, 1);
  assert.equal(next[0].panels[0].bubbles[0].textEn, "Default English");
  assert.equal(next[0].panels[0].bubbles[1].textEn, "Custom User English");
});
