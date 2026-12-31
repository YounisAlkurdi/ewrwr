import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

test("firestore rules enforce Eight Pillars and Dirty Dozen defenses", () => {
  const rulesPath = fs.existsSync("firestore.rules") ? "firestore.rules" : "DRAFT_firestore.rules";
  const rules = fs.readFileSync(rulesPath, "utf8");

  // Pillar 0: rules_version 2 & default-deny catch-all
  assert.match(rules, /rules_version\s*=\s*'2';/);
  assert.match(rules, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;\s*\}/);

  // Pillar 1: Master Gate via ownsProject parent check on all subcollections
  assert.match(rules, /function ownsProject\(projectId\)/);
  assert.ok((rules.match(/ownsProject\(projectId\)/g) || []).length >= 8, "Every subcollection write/get must verify parent project ownership");

  // Pillar 2: Validation blueprints called on create & update with strict hasAll/hasOnly and affectedKeys
  for (const fn of ["isValidUserProfile", "isValidStudioProject", "isValidStoryBible", "isValidChapter", "isValidSnapshot"]) {
    assert.ok(rules.includes(`function ${fn}(`), `Missing validation helper ${fn}`);
    assert.ok((rules.match(new RegExp(`${fn}\\(incoming\\(\\)`, "g")) || []).length >= 1);
  }
  assert.match(rules, /data\.keys\(\)\.hasAll\(/);
  assert.match(rules, /data\.keys\(\)\.hasOnly\(/);
  assert.match(rules, /diff\(existing\(\)\)\.affectedKeys\(\)\.hasOnly\(/);

  // Pillar 3: Path ID poisoning guard
  assert.match(rules, /function isValidId\(id\)/);
  assert.match(rules, /id\.matches\('\^\[a-zA-Z0-9_\\\\-\]\+\$'\)/);

  // Pillar 4 & 13: Email verified + server timestamps + immutability
  assert.match(rules, /request\.auth\.token\.email_verified == true/);
  assert.match(rules, /incoming\(\)\.createdAt == request\.time/);
  assert.match(rules, /incoming\(\)\.updatedAt == request\.time/);
  assert.match(rules, /incoming\(\)\.ownerId == existing\(\)\.ownerId/);
  assert.match(rules, /incoming\(\)\.createdAt == existing\(\)\.createdAt/);

  // Pillar 6: PII isolation — no list on /users
  assert.match(rules, /match \/users\/\{userId\}[\s\S]*?allow list: if false;/);

  // Pillar 8: No blanket allow list: if isSignedIn();
  assert.doesNotMatch(rules, /allow list:\s*if\s*isSignedIn\(\)\s*;/);
  assert.doesNotMatch(rules, /allow read:\s*if\s*isSignedIn\(\)\s*;/);

  // Existence probes via getDoc must guard resource == null before existing().ownerId
  assert.ok(
    (rules.match(/resource == null \|\| existing\(\)\.ownerId == request\.auth\.uid/g) || []).length >= 4,
    "Projects and subcollections allow get must handle resource == null without throwing permission errors",
  );

  // Every collection from firebase-blueprint.json is matched
  const blueprint = JSON.parse(fs.readFileSync("firebase-blueprint.json", "utf8")) as {
    firestore: Record<string, unknown>;
  };
  for (const colPath of Object.keys(blueprint.firestore)) {
    const tail = colPath.split("/").slice(-2).join("/");
    assert.ok(rules.includes(`match /${tail}`), `Missing rule block for blueprint path ${colPath}`);
  }
});
