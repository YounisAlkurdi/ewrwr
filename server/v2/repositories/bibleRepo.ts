import {
  type AssetCategory,
  type CharacterRecord,
  type EnvironmentRecord,
  type MotionRuleRecord,
  type OutfitRecord,
  type PropCardRecord,
  type SubLandmarkRecord,
  type WorldFactRecord,
  assertNonEmptyString,
  assertSafeId,
  assertSafeMediaUrl,
  normalizeEntityKey,
  nowIso,
  sanitizeAssetCategory,
} from "../domain/entities";
import {
  ConflictError,
  InvariantViolationError,
  NotFoundError,
  ValidationError,
} from "../domain/errors";
import {
  type SqlRow,
  asNullableStr,
  asNum,
  asStr,
  assertNoSilentMediaWipe,
  genId,
  isUniqueConstraintError,
  mapCharacter,
  mapEnvironment,
  mapMotionRule,
  mapOutfit,
  mapPropCard,
  mapSubLandmark,
  mapWorldFact,
} from "./rowMappers";
import type { RepoContext } from "./repoCore";

// ==================== CHARACTERS & OUTFITS ====================

export function upsertCharacterOp(
  ctx: RepoContext,
  input: {
    id?: string;
    projectId: string;
    canonicalName: string;
    role?: string;
    portraitUrl?: string | null;
    expressionsSheetUrl?: string | null;
    extra?: Record<string, unknown>;
    deletedAt?: string | null;
    allowClearMedia?: boolean;
  },
): CharacterRecord {
  const id = input.id ? assertSafeId(input.id, "id") : genId("char");
  const canonicalName = assertNonEmptyString(input.canonicalName, "canonicalName", 160);
  const role =
    typeof input.role === "string" && input.role.trim() ? input.role.trim() : "supporting";
  const portraitUrl = assertSafeMediaUrl(input.portraitUrl, "portraitUrl");
  const expressionsSheetUrl = assertSafeMediaUrl(
    input.expressionsSheetUrl,
    "expressionsSheetUrl",
  );
  const extraJson = JSON.stringify(input.extra ?? {});
  const now = nowIso();

  return ctx.withTransaction(() => {
    ctx.assertLiveProject(input.projectId);
    const existing = ctx.db
      .prepare(`SELECT * FROM characters WHERE id = ?`)
      .get(id) as SqlRow | undefined;
    if (!existing) {
      ctx.db
        .prepare(
          `INSERT INTO characters (id, project_id, canonical_name, role, portrait_url, expressions_sheet_url, extra_json, version, created_at, updated_at, deleted_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
        )
        .run(
          id,
          input.projectId,
          canonicalName,
          role,
          portraitUrl,
          expressionsSheetUrl,
          extraJson,
          now,
          now,
          input.deletedAt ?? null,
        );
      ctx.logAudit(input.projectId, "character", id, "create", 1, canonicalName);
    } else {
      assertNoSilentMediaWipe(
        asNullableStr(existing.portrait_url),
        portraitUrl,
        input.allowClearMedia,
        `character:${canonicalName}.portraitUrl`,
      );
      assertNoSilentMediaWipe(
        asNullableStr(existing.expressions_sheet_url),
        expressionsSheetUrl,
        input.allowClearMedia,
        `character:${canonicalName}.expressionsSheetUrl`,
      );
      const nextVersion = asNum(existing.version, 1) + 1;
      ctx.db
        .prepare(
          `UPDATE characters
           SET canonical_name = ?, role = ?, portrait_url = ?, expressions_sheet_url = ?, extra_json = ?, version = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(
          canonicalName,
          role,
          portraitUrl,
          expressionsSheetUrl,
          extraJson,
          nextVersion,
          now,
          id,
        );
      ctx.logAudit(input.projectId, "character", id, "update", nextVersion, canonicalName);
    }
    return mapCharacter(ctx.db.prepare(`SELECT * FROM characters WHERE id = ?`).get(id) as SqlRow);
  });
}

export function softDeleteCharacterOp(
  ctx: RepoContext,
  id: string,
  expectedVersion: number,
): CharacterRecord {
  return ctx.withTransaction(() => {
    const existing = ctx.assertLiveRow("characters", id, "الشخصية");
    ctx.assertVersionMatch(existing, expectedVersion, "الشخصية");
    const nextVersion = expectedVersion + 1;
    const now = nowIso();
    ctx.db
      .prepare(`UPDATE characters SET deleted_at = ?, version = ?, updated_at = ? WHERE id = ?`)
      .run(now, nextVersion, now, id);
    ctx.logAudit(
      asStr(existing.project_id),
      "character",
      id,
      "soft_delete",
      nextVersion,
      asStr(existing.canonical_name),
    );
    return mapCharacter(ctx.db.prepare(`SELECT * FROM characters WHERE id = ?`).get(id) as SqlRow);
  });
}

export function upsertOutfitOp(
  ctx: RepoContext,
  input: {
    id?: string;
    projectId: string;
    characterId?: string | null;
    name: string;
    description?: string;
    referenceUrl?: string | null;
    extra?: Record<string, unknown>;
    deletedAt?: string | null;
    allowClearMedia?: boolean;
  },
): OutfitRecord {
  const id = input.id ? assertSafeId(input.id, "id") : genId("outfit");
  const name = assertNonEmptyString(input.name, "name", 160);
  const description = typeof input.description === "string" ? input.description : "";
  const referenceUrl = assertSafeMediaUrl(input.referenceUrl, "referenceUrl");
  const characterId = input.characterId ? assertSafeId(input.characterId, "characterId") : null;
  const extraJson = JSON.stringify(input.extra ?? {});
  const now = nowIso();

  return ctx.withTransaction(() => {
    ctx.assertLiveProject(input.projectId);
    const validCharId =
      characterId && ctx.getRowState("characters", characterId) !== "missing" ? characterId : null;
    const existing = ctx.db
      .prepare(`SELECT * FROM outfits WHERE id = ?`)
      .get(id) as SqlRow | undefined;
    if (!existing) {
      ctx.db
        .prepare(
          `INSERT INTO outfits (id, project_id, character_id, name, description, reference_url, extra_json, version, created_at, updated_at, deleted_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
        )
        .run(
          id,
          input.projectId,
          validCharId,
          name,
          description,
          referenceUrl,
          extraJson,
          now,
          now,
          input.deletedAt ?? null,
        );
      ctx.logAudit(input.projectId, "outfit", id, "create", 1, name);
    } else {
      assertNoSilentMediaWipe(
        asNullableStr(existing.reference_url),
        referenceUrl,
        input.allowClearMedia,
        `outfit:${name}.referenceUrl`,
      );
      const nextVersion = asNum(existing.version, 1) + 1;
      ctx.db
        .prepare(
          `UPDATE outfits
           SET character_id = ?, name = ?, description = ?, reference_url = ?, extra_json = ?, version = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(validCharId, name, description, referenceUrl, extraJson, nextVersion, now, id);
      ctx.logAudit(input.projectId, "outfit", id, "update", nextVersion, name);
    }
    return mapOutfit(ctx.db.prepare(`SELECT * FROM outfits WHERE id = ?`).get(id) as SqlRow);
  });
}

export function softDeleteOutfitOp(
  ctx: RepoContext,
  id: string,
  expectedVersion: number,
): OutfitRecord {
  return ctx.withTransaction(() => {
    const existing = ctx.assertLiveRow("outfits", id, "الزي");
    ctx.assertVersionMatch(existing, expectedVersion, "الزي");
    const nextVersion = expectedVersion + 1;
    const now = nowIso();
    ctx.db
      .prepare(`UPDATE outfits SET deleted_at = ?, version = ?, updated_at = ? WHERE id = ?`)
      .run(now, nextVersion, now, id);
    ctx.logAudit(
      asStr(existing.project_id),
      "outfit",
      id,
      "soft_delete",
      nextVersion,
      asStr(existing.name),
    );
    return mapOutfit(ctx.db.prepare(`SELECT * FROM outfits WHERE id = ?`).get(id) as SqlRow);
  });
}

// ==================== ENVIRONMENTS & SUB-LANDMARKS ====================

export function createEnvironmentOp(
  ctx: RepoContext,
  input: {
    id?: string;
    projectId: string;
    name: string;
    landmarks?: string;
    englishDesc?: string;
    lightingDefault?: string;
    referenceUrl?: string | null;
    referenceUpdatedAt?: string | null;
    extra?: Record<string, unknown>;
    deletedAt?: string | null;
  },
): EnvironmentRecord {
  const id = input.id ? assertSafeId(input.id, "id") : genId("env");
  const name = assertNonEmptyString(input.name, "name", 200);
  const normalizedKey = normalizeEntityKey(name);
  if (!normalizedKey) {
    throw new ValidationError("اسم المكان لا يحتوي حروفاً أو أرقاماً صالحة.", { field: "name" });
  }
  const landmarks = typeof input.landmarks === "string" ? input.landmarks : "";
  const englishDesc = typeof input.englishDesc === "string" ? input.englishDesc : "";
  const lightingDefault = typeof input.lightingDefault === "string" ? input.lightingDefault : "";
  const referenceUrl = assertSafeMediaUrl(input.referenceUrl, "referenceUrl");
  const extraJson = JSON.stringify(input.extra ?? {});
  const now = nowIso();

  try {
    ctx.withTransaction(() => {
      ctx.assertLiveProject(input.projectId);
      ctx.db
        .prepare(
          `INSERT INTO environments (id, project_id, name, normalized_key, landmarks, english_desc, lighting_default, reference_url, reference_updated_at, extra_json, version, created_at, updated_at, deleted_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
        )
        .run(
          id,
          input.projectId,
          name,
          normalizedKey,
          landmarks,
          englishDesc,
          lightingDefault,
          referenceUrl,
          input.referenceUpdatedAt ?? null,
          extraJson,
          now,
          now,
          input.deletedAt ?? null,
        );
      ctx.logAudit(input.projectId, "environment", id, "create", 1, name);
    });
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      throw new ConflictError("معرّف المكان مستخدم بالفعل.", { id });
    }
    throw err;
  }
  return mapEnvironment(ctx.db.prepare(`SELECT * FROM environments WHERE id = ?`).get(id) as SqlRow);
}

export function getEnvironmentOp(
  ctx: RepoContext,
  id: string,
  includeDeleted = false,
): EnvironmentRecord {
  const row = ctx.db
    .prepare(`SELECT * FROM environments WHERE id = ?`)
    .get(id) as SqlRow | undefined;
  if (!row || (!includeDeleted && row.deleted_at)) {
    throw new NotFoundError("المكان غير موجود.", { id });
  }
  return mapEnvironment(row);
}

export function updateEnvironmentOp(
  ctx: RepoContext,
  id: string,
  input: {
    version: number;
    name?: string;
    landmarks?: string;
    englishDesc?: string;
    lightingDefault?: string;
    referenceUrl?: string | null;
    allowClearMedia?: boolean;
    extra?: Record<string, unknown>;
  },
): EnvironmentRecord {
  return ctx.withTransaction(() => {
    const existing = ctx.assertLiveRow("environments", id, "المكان");
    ctx.assertVersionMatch(existing, input.version, "المكان");
    const name =
      input.name !== undefined ? assertNonEmptyString(input.name, "name", 200) : asStr(existing.name);
    const normalizedKey = normalizeEntityKey(name);
    if (!normalizedKey) {
      throw new ValidationError("اسم المكان لا يحتوي حروفاً أو أرقاماً صالحة.", { field: "name" });
    }
    const nextUrl =
      input.referenceUrl !== undefined
        ? assertSafeMediaUrl(input.referenceUrl, "referenceUrl")
        : asNullableStr(existing.reference_url);
    assertNoSilentMediaWipe(
      asNullableStr(existing.reference_url),
      nextUrl,
      input.allowClearMedia,
      `environment:${name}.referenceUrl`,
    );
    const nextVersion = input.version + 1;
    const now = nowIso();
    ctx.db
      .prepare(
        `UPDATE environments
         SET name = ?, normalized_key = ?, landmarks = ?, english_desc = ?, lighting_default = ?, reference_url = ?, extra_json = ?, version = ?, updated_at = ?
         WHERE id = ? AND version = ? AND deleted_at IS NULL`,
      )
      .run(
        name,
        normalizedKey,
        input.landmarks !== undefined ? String(input.landmarks) : asStr(existing.landmarks),
        input.englishDesc !== undefined ? String(input.englishDesc) : asStr(existing.english_desc),
        input.lightingDefault !== undefined
          ? String(input.lightingDefault)
          : asStr(existing.lighting_default),
        nextUrl,
        input.extra !== undefined ? JSON.stringify(input.extra) : asStr(existing.extra_json, "{}"),
        nextVersion,
        now,
        id,
        input.version,
      );
    ctx.logAudit(asStr(existing.project_id), "environment", id, "update", nextVersion, name);
    return getEnvironmentOp(ctx, id);
  });
}

export function softDeleteEnvironmentOp(
  ctx: RepoContext,
  id: string,
  expectedVersion: number,
): EnvironmentRecord {
  return ctx.withTransaction(() => {
    const existing = ctx.assertLiveRow("environments", id, "المكان");
    ctx.assertVersionMatch(existing, expectedVersion, "المكان");
    const nextVersion = expectedVersion + 1;
    const now = nowIso();
    ctx.db
      .prepare(`UPDATE environments SET deleted_at = ?, version = ?, updated_at = ? WHERE id = ?`)
      .run(now, nextVersion, now, id);
    ctx.logAudit(
      asStr(existing.project_id),
      "environment",
      id,
      "soft_delete",
      nextVersion,
      asStr(existing.name),
    );
    return getEnvironmentOp(ctx, id, true);
  });
}

export function restoreEnvironmentOp(
  ctx: RepoContext,
  id: string,
  expectedVersion: number,
): EnvironmentRecord {
  return ctx.withTransaction(() => {
    const row = ctx.db
      .prepare(`SELECT * FROM environments WHERE id = ?`)
      .get(id) as SqlRow | undefined;
    if (!row) throw new NotFoundError("المكان غير موجود.", { id });
    ctx.assertVersionMatch(row, expectedVersion, "المكان");
    const nextVersion = expectedVersion + 1;
    const now = nowIso();
    ctx.db
      .prepare(`UPDATE environments SET deleted_at = NULL, version = ?, updated_at = ? WHERE id = ?`)
      .run(nextVersion, now, id);
    ctx.logAudit(asStr(row.project_id), "environment", id, "restore", nextVersion, asStr(row.name));
    return getEnvironmentOp(ctx, id);
  });
}

export function createSubLandmarkOp(
  ctx: RepoContext,
  input: {
    id?: string;
    projectId: string;
    environmentId: string;
    name: string;
    category?: AssetCategory;
    descriptionAr?: string;
    descriptionEn?: string;
    referenceUrl?: string | null;
    extra?: Record<string, unknown>;
  },
): SubLandmarkRecord {
  const id = input.id ? assertSafeId(input.id, "id") : genId("sub");
  const name = assertNonEmptyString(input.name, "name", 200);
  const normalizedKey = normalizeEntityKey(name);
  if (!normalizedKey) {
    throw new ValidationError("اسم المعلم الفرعي غير صالح.", { field: "name" });
  }
  const category = sanitizeAssetCategory(input.category ?? "side-landmark");
  const referenceUrl = assertSafeMediaUrl(input.referenceUrl, "referenceUrl");
  const now = nowIso();

  try {
    ctx.withTransaction(() => {
      const env = ctx.db
        .prepare(`SELECT id, project_id, deleted_at FROM environments WHERE id = ?`)
        .get(input.environmentId) as SqlRow | undefined;
      if (!env || env.deleted_at) {
        throw new InvariantViolationError("لا يمكن إضافة معلم فرعي لمكان غير موجود أو محذوف.", {
          environmentId: input.environmentId,
        });
      }
      if (asStr(env.project_id) !== input.projectId) {
        throw new InvariantViolationError("المكان يتبع لمشروع آخر.", {
          environmentId: input.environmentId,
          projectId: input.projectId,
        });
      }
      ctx.db
        .prepare(
          `INSERT INTO sub_landmarks (id, project_id, environment_id, name, normalized_key, category, description_ar, description_en, reference_url, extra_json, version, created_at, updated_at, deleted_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, NULL)`,
        )
        .run(
          id,
          input.projectId,
          input.environmentId,
          name,
          normalizedKey,
          category,
          typeof input.descriptionAr === "string" ? input.descriptionAr : "",
          typeof input.descriptionEn === "string" ? input.descriptionEn : "",
          referenceUrl,
          JSON.stringify(input.extra ?? {}),
          now,
          now,
        );
      ctx.logAudit(input.projectId, "sub_landmark", id, "create", 1, name);
    });
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      throw new ConflictError(`المعلم الفرعي "${name}" موجود بالفعل داخل هذا المكان.`, {
        environmentId: input.environmentId,
        normalizedKey,
      });
    }
    throw err;
  }
  return mapSubLandmark(
    ctx.db.prepare(`SELECT * FROM sub_landmarks WHERE id = ?`).get(id) as SqlRow,
  );
}

export function updateSubLandmarkOp(
  ctx: RepoContext,
  id: string,
  input: {
    version: number;
    name?: string;
    category?: AssetCategory;
    descriptionAr?: string;
    descriptionEn?: string;
    referenceUrl?: string | null;
    allowClearMedia?: boolean;
    extra?: Record<string, unknown>;
  },
): SubLandmarkRecord {
  try {
    return ctx.withTransaction(() => {
      const existing = ctx.assertLiveRow("sub_landmarks", id, "المعلم الفرعي");
      ctx.assertVersionMatch(existing, input.version, "المعلم الفرعي");
      const name =
        input.name !== undefined ? assertNonEmptyString(input.name, "name", 200) : asStr(existing.name);
      const normalizedKey = normalizeEntityKey(name);
      if (!normalizedKey) {
        throw new ValidationError("اسم المعلم الفرعي غير صالح.", { field: "name" });
      }
      const nextUrl =
        input.referenceUrl !== undefined
          ? assertSafeMediaUrl(input.referenceUrl, "referenceUrl")
          : asNullableStr(existing.reference_url);
      assertNoSilentMediaWipe(
        asNullableStr(existing.reference_url),
        nextUrl,
        input.allowClearMedia,
        `subLandmark:${name}.referenceUrl`,
      );
      const nextVersion = input.version + 1;
      const now = nowIso();
      ctx.db
        .prepare(
          `UPDATE sub_landmarks
           SET name = ?, normalized_key = ?, category = ?, description_ar = ?, description_en = ?, reference_url = ?, extra_json = ?, version = ?, updated_at = ?
           WHERE id = ? AND version = ? AND deleted_at IS NULL`,
        )
        .run(
          name,
          normalizedKey,
          input.category ? sanitizeAssetCategory(input.category) : asStr(existing.category),
          input.descriptionAr !== undefined
            ? String(input.descriptionAr)
            : asStr(existing.description_ar),
          input.descriptionEn !== undefined
            ? String(input.descriptionEn)
            : asStr(existing.description_en),
          nextUrl,
          input.extra !== undefined ? JSON.stringify(input.extra) : asStr(existing.extra_json, "{}"),
          nextVersion,
          now,
          id,
          input.version,
        );
      ctx.logAudit(asStr(existing.project_id), "sub_landmark", id, "update", nextVersion, name);
      return mapSubLandmark(
        ctx.db.prepare(`SELECT * FROM sub_landmarks WHERE id = ?`).get(id) as SqlRow,
      );
    });
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      throw new ConflictError("يوجد معلم فرعي بنفس الاسم داخل هذا المكان.", { name: input.name });
    }
    throw err;
  }
}

export function softDeleteSubLandmarkOp(
  ctx: RepoContext,
  id: string,
  expectedVersion: number,
): SubLandmarkRecord {
  return ctx.withTransaction(() => {
    const existing = ctx.assertLiveRow("sub_landmarks", id, "المعلم الفرعي");
    ctx.assertVersionMatch(existing, expectedVersion, "المعلم الفرعي");
    const nextVersion = expectedVersion + 1;
    const now = nowIso();
    ctx.db
      .prepare(`UPDATE sub_landmarks SET deleted_at = ?, version = ?, updated_at = ? WHERE id = ?`)
      .run(now, nextVersion, now, id);
    ctx.logAudit(
      asStr(existing.project_id),
      "sub_landmark",
      id,
      "soft_delete",
      nextVersion,
      asStr(existing.name),
    );
    return mapSubLandmark(
      ctx.db.prepare(`SELECT * FROM sub_landmarks WHERE id = ?`).get(id) as SqlRow,
    );
  });
}

// ==================== PROP CARDS ====================

export function createPropCardOp(
  ctx: RepoContext,
  input: {
    id?: string;
    projectId: string;
    name: string;
    category?: AssetCategory;
    canonicalDescAr?: string;
    canonicalDescEn?: string;
    defaultGrasp?: string;
    heroImageUrl?: string | null;
    extra?: Record<string, unknown>;
  },
): PropCardRecord {
  const id = input.id ? assertSafeId(input.id, "id") : genId("prop");
  const name = assertNonEmptyString(input.name, "name", 200);
  const normalizedKey = normalizeEntityKey(name);
  if (!normalizedKey) {
    throw new ValidationError("اسم الأداة (prop) غير صالح.", { field: "name" });
  }
  const heroImageUrl = assertSafeMediaUrl(input.heroImageUrl, "heroImageUrl");
  const now = nowIso();

  try {
    ctx.withTransaction(() => {
      ctx.assertLiveProject(input.projectId);
      ctx.db
        .prepare(
          `INSERT INTO prop_cards (id, project_id, name, normalized_key, category, canonical_desc_ar, canonical_desc_en, default_grasp, hero_image_url, extra_json, version, created_at, updated_at, deleted_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, NULL)`,
        )
        .run(
          id,
          input.projectId,
          name,
          normalizedKey,
          sanitizeAssetCategory(input.category ?? "prop"),
          typeof input.canonicalDescAr === "string" ? input.canonicalDescAr : "",
          typeof input.canonicalDescEn === "string" ? input.canonicalDescEn : "",
          typeof input.defaultGrasp === "string" && input.defaultGrasp.trim()
            ? input.defaultGrasp.trim()
            : "palm-cradle",
          heroImageUrl,
          JSON.stringify(input.extra ?? {}),
          now,
          now,
        );
      ctx.logAudit(input.projectId, "prop_card", id, "create", 1, name);
    });
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      throw new ConflictError(`الأداة "${name}" موجودة بالفعل في المشروع (بعد التطبيع العربي).`, {
        projectId: input.projectId,
        normalizedKey,
      });
    }
    throw err;
  }
  return mapPropCard(ctx.db.prepare(`SELECT * FROM prop_cards WHERE id = ?`).get(id) as SqlRow);
}

export function updatePropCardOp(
  ctx: RepoContext,
  id: string,
  input: {
    version: number;
    name?: string;
    category?: AssetCategory;
    canonicalDescAr?: string;
    canonicalDescEn?: string;
    defaultGrasp?: string;
    heroImageUrl?: string | null;
    allowClearMedia?: boolean;
    extra?: Record<string, unknown>;
  },
): PropCardRecord {
  try {
    return ctx.withTransaction(() => {
      const existing = ctx.assertLiveRow("prop_cards", id, "الأداة");
      ctx.assertVersionMatch(existing, input.version, "الأداة");
      const name =
        input.name !== undefined ? assertNonEmptyString(input.name, "name", 200) : asStr(existing.name);
      const normalizedKey = normalizeEntityKey(name);
      if (!normalizedKey) {
        throw new ValidationError("اسم الأداة غير صالح.", { field: "name" });
      }
      const nextUrl =
        input.heroImageUrl !== undefined
          ? assertSafeMediaUrl(input.heroImageUrl, "heroImageUrl")
          : asNullableStr(existing.hero_image_url);
      assertNoSilentMediaWipe(
        asNullableStr(existing.hero_image_url),
        nextUrl,
        input.allowClearMedia,
        `propCard:${name}.heroImageUrl`,
      );
      const nextVersion = input.version + 1;
      const now = nowIso();
      ctx.db
        .prepare(
          `UPDATE prop_cards
           SET name = ?, normalized_key = ?, category = ?, canonical_desc_ar = ?, canonical_desc_en = ?, default_grasp = ?, hero_image_url = ?, extra_json = ?, version = ?, updated_at = ?
           WHERE id = ? AND version = ? AND deleted_at IS NULL`,
        )
        .run(
          name,
          normalizedKey,
          input.category ? sanitizeAssetCategory(input.category) : asStr(existing.category),
          input.canonicalDescAr !== undefined
            ? String(input.canonicalDescAr)
            : asStr(existing.canonical_desc_ar),
          input.canonicalDescEn !== undefined
            ? String(input.canonicalDescEn)
            : asStr(existing.canonical_desc_en),
          input.defaultGrasp !== undefined
            ? String(input.defaultGrasp)
            : asStr(existing.default_grasp),
          nextUrl,
          input.extra !== undefined ? JSON.stringify(input.extra) : asStr(existing.extra_json, "{}"),
          nextVersion,
          now,
          id,
          input.version,
        );
      ctx.logAudit(asStr(existing.project_id), "prop_card", id, "update", nextVersion, name);
      return mapPropCard(ctx.db.prepare(`SELECT * FROM prop_cards WHERE id = ?`).get(id) as SqlRow);
    });
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      throw new ConflictError("توجد أداة أخرى بنفس الاسم المطبع في هذا المشروع.", {
        name: input.name,
      });
    }
    throw err;
  }
}

export function softDeletePropCardOp(
  ctx: RepoContext,
  id: string,
  expectedVersion: number,
): PropCardRecord {
  return ctx.withTransaction(() => {
    const existing = ctx.assertLiveRow("prop_cards", id, "الأداة");
    ctx.assertVersionMatch(existing, expectedVersion, "الأداة");
    const nextVersion = expectedVersion + 1;
    const now = nowIso();
    ctx.db
      .prepare(`UPDATE prop_cards SET deleted_at = ?, version = ?, updated_at = ? WHERE id = ?`)
      .run(now, nextVersion, now, id);
    ctx.logAudit(
      asStr(existing.project_id),
      "prop_card",
      id,
      "soft_delete",
      nextVersion,
      asStr(existing.name),
    );
    return mapPropCard(ctx.db.prepare(`SELECT * FROM prop_cards WHERE id = ?`).get(id) as SqlRow);
  });
}

// ==================== WORLD FACTS & MOTION RULES ====================

export function upsertWorldFactOp(
  ctx: RepoContext,
  input: {
    id?: string;
    projectId: string;
    fact: string;
    category?: string;
    extra?: Record<string, unknown>;
  },
): WorldFactRecord {
  const id = input.id ? assertSafeId(input.id, "id") : genId("fact");
  const fact = assertNonEmptyString(input.fact, "fact", 2000);
  const category =
    typeof input.category === "string" && input.category.trim() ? input.category.trim() : "world";
  const now = nowIso();
  return ctx.withTransaction(() => {
    ctx.assertLiveProject(input.projectId);
    const existing = ctx.db
      .prepare(`SELECT * FROM world_facts WHERE id = ?`)
      .get(id) as SqlRow | undefined;
    if (!existing) {
      ctx.db
        .prepare(
          `INSERT INTO world_facts (id, project_id, fact, category, extra_json, version, created_at, updated_at, deleted_at)
           VALUES (?, ?, ?, ?, ?, 1, ?, ?, NULL)`,
        )
        .run(id, input.projectId, fact, category, JSON.stringify(input.extra ?? {}), now, now);
    } else {
      ctx.db
        .prepare(
          `UPDATE world_facts SET fact = ?, category = ?, extra_json = ?, version = version + 1, updated_at = ? WHERE id = ?`,
        )
        .run(fact, category, JSON.stringify(input.extra ?? {}), now, id);
    }
    return mapWorldFact(ctx.db.prepare(`SELECT * FROM world_facts WHERE id = ?`).get(id) as SqlRow);
  });
}

export function upsertMotionRuleOp(
  ctx: RepoContext,
  input: {
    id?: string;
    projectId: string;
    shotName: string;
    description?: string;
    extra?: Record<string, unknown>;
  },
): MotionRuleRecord {
  const id = input.id ? assertSafeId(input.id, "id") : genId("rule");
  const shotName = assertNonEmptyString(input.shotName, "shotName", 200);
  const description = typeof input.description === "string" ? input.description : "";
  const now = nowIso();
  return ctx.withTransaction(() => {
    ctx.assertLiveProject(input.projectId);
    const existing = ctx.db
      .prepare(`SELECT * FROM motion_rules WHERE id = ?`)
      .get(id) as SqlRow | undefined;
    if (!existing) {
      ctx.db
        .prepare(
          `INSERT INTO motion_rules (id, project_id, shot_name, description, extra_json, version, created_at, updated_at, deleted_at)
           VALUES (?, ?, ?, ?, ?, 1, ?, ?, NULL)`,
        )
        .run(id, input.projectId, shotName, description, JSON.stringify(input.extra ?? {}), now, now);
    } else {
      ctx.db
        .prepare(
          `UPDATE motion_rules SET shot_name = ?, description = ?, extra_json = ?, version = version + 1, updated_at = ? WHERE id = ?`,
        )
        .run(shotName, description, JSON.stringify(input.extra ?? {}), now, id);
    }
    return mapMotionRule(
      ctx.db.prepare(`SELECT * FROM motion_rules WHERE id = ?`).get(id) as SqlRow,
    );
  });
}
