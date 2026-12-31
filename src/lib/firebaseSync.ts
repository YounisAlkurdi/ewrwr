import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from "firebase/firestore";
import type { User } from "firebase/auth";
import type { StudioProject } from "../types/studio";
import { db, handleFirestoreError, OperationType } from "./firebase";
import {
  clampMapTopKeys,
  clampString,
  estimateJsonBytes,
  preferNonEmptyUrl,
  preserveCloudUrlsInBible,
  preserveCloudUrlsInChapter,
  sanitizeUrlForFirestore,
  stripForFirestore,
  toSafeFirestoreId,
  type CloudBibleDoc,
  type CloudChapterDoc,
  type CloudProjectRestorePayload,
  type CloudProjectRoot,
} from "./firebaseSanitize";

const FIRESTORE_SAFE_DOC_BYTES = 850 * 1024;
const MAX_CHAPTERS_PER_SYNC = 40;

const inFlightProfileSync = new Map<string, Promise<void>>();

export async function syncUserProfile(user: User): Promise<void> {
  if (!user.uid || !user.email || !user.emailVerified) return;
  const userId = toSafeFirestoreId(user.uid, "user");
  const existingPromise = inFlightProfileSync.get(userId);
  if (existingPromise) return existingPromise;

  const task = (async () => {
    const path = `users/${userId}`;
    const ref = doc(db, "users", userId);
    const cleanEmail = clampString(user.email!.trim(), 254);
    const cleanDisplayName = clampString((user.displayName || "").trim(), 120);
    const cleanPhotoUrl = sanitizeUrlForFirestore(user.photoURL || "");

    let docExists = false;
    try {
      const existing = await getDoc(ref);
      docExists = existing.exists();
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, path);
    }

    const now = serverTimestamp();
    if (docExists) {
      try {
        await updateDoc(ref, {
          email: cleanEmail,
          displayName: cleanDisplayName,
          photoURL: cleanPhotoUrl,
          updatedAt: now,
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, path);
      }
    } else {
      try {
        await setDoc(ref, {
          uid: userId,
          email: cleanEmail,
          displayName: cleanDisplayName,
          photoURL: cleanPhotoUrl,
          createdAt: now,
          updatedAt: now,
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, path);
      }
    }
  })().finally(() => {
    inFlightProfileSync.delete(userId);
  });

  inFlightProfileSync.set(userId, task);
  return task;
}

/**
 * Saves a compact, base64-free cloud backup of the active project:
 * - /projects/{projectId} (root metadata)
 * - /projects/{projectId}/bibles/main (characters, outfits, environments, props, arcs, style)
 * - /projects/{projectId}/chapters/{chapterId} (chapters & panels with bilingual bubbles)
 * - optional snapshot record under /projects/{projectId}/snapshots/{snapshotId}
 */
export async function saveProjectToCloud(
  user: User,
  project: StudioProject,
  options?: { createSnapshot?: boolean; snapshotLabel?: string },
): Promise<{ chaptersSaved: number; skippedOversized: number; bibleSkippedOversized: boolean }> {
  if (!user.uid || !user.emailVerified) {
    throw new Error("يجب تسجيل الدخول بحساب Google موثّق للمزامنة السحابية.");
  }
  const ownerId = toSafeFirestoreId(user.uid, "user");
  const projectId = toSafeFirestoreId(project.id, "project");
  const projectPath = `projects/${projectId}`;
  const now = serverTimestamp();

  // 1. Upsert root project doc
  const projectRef = doc(db, "projects", projectId);
  let projectExists = false;
  let existingRootData: CloudProjectRoot | null = null;
  try {
    const snap = await getDoc(projectRef);
    projectExists = snap.exists();
    if (projectExists) {
      existingRootData = snap.data() as CloudProjectRoot;
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, projectPath);
  }

  const rootPayload = {
    id: projectId,
    ownerId,
    title: clampString((project.title || "").trim() || existingRootData?.title || "مشروع بلا عنوان", 200),
    genre: clampString(project.format || existingRootData?.genre || "", 160),
    summary: clampString(project.synopsis?.logline || existingRootData?.summary || "", 4000),
    seriesCoverUrl: sanitizeUrlForFirestore(
      preferNonEmptyUrl(project.seriesCoverUrl, existingRootData?.seriesCoverUrl) || "",
    ),
    activeChapterId: clampString(
      existingRootData?.activeChapterId && project.chapters.some((c) => c.id === existingRootData?.activeChapterId)
        ? existingRootData.activeChapterId
        : project.chapters[0]?.id || "",
      128,
    ),
    selectedTextProviderId: clampString(project.selectedTextProviderId || "", 80),
    selectedImageProviderId: clampString(project.selectedImageProviderId || "", 80),
    selectedImageModel: clampString(project.selectedImageModel || "", 160),
    chapterCount: Math.min(500, Math.max(0, project.chapters.length)),
    schemaVersion: 1,
    updatedAt: now,
  };

  try {
    if (projectExists) {
      await setDoc(projectRef, rootPayload, { merge: true });
    } else {
      await setDoc(projectRef, { ...rootPayload, createdAt: now });
    }
  } catch (error) {
    handleFirestoreError(error, projectExists ? OperationType.UPDATE : OperationType.CREATE, projectPath);
  }

  // 2. Upsert story bible doc (never overwriting existing cloud URLs with empty local slots)
  const biblePath = `projects/${projectId}/bibles/main`;
  const bibleRef = doc(db, "projects", projectId, "bibles", "main");
  let bibleExists = false;
  let existingBibleData: CloudBibleDoc | null = null;
  if (projectExists) {
    try {
      const bibleSnap = await getDoc(bibleRef);
      bibleExists = bibleSnap.exists();
      if (bibleExists) {
        existingBibleData = bibleSnap.data() as CloudBibleDoc;
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, biblePath);
    }
  }

  const rawBibleCore = {
    projectId,
    ownerId,
    characters: stripForFirestore((project.characters || []).slice(0, 80)),
    outfits: stripForFirestore((project.outfits || []).slice(0, 160)),
    environments: stripForFirestore((project.environments || []).slice(0, 80)),
    propCards: stripForFirestore((project.propCards || []).slice(0, 160)),
    storyArcs: stripForFirestore((project.seasonArcs || []).slice(0, 40)),
    worldFacts: stripForFirestore((project.worldFacts || []).slice(0, 200)),
    styleProfile: clampMapTopKeys(project.styleProfile, 70),
    contentGuardrails: clampMapTopKeys(project.contentGuardrails, 70),
    updatedAt: now,
  };
  const bibleCore = preserveCloudUrlsInBible(rawBibleCore, existingBibleData);

  let bibleSkippedOversized = false;
  if (estimateJsonBytes(bibleCore) <= FIRESTORE_SAFE_DOC_BYTES) {
    try {
      if (bibleExists) {
        await setDoc(bibleRef, bibleCore, { merge: true });
      } else {
        await setDoc(bibleRef, { ...bibleCore, createdAt: now });
      }
    } catch (error) {
      handleFirestoreError(error, bibleExists ? OperationType.UPDATE : OperationType.CREATE, biblePath);
    }
  } else {
    bibleSkippedOversized = true;
  }

  // 3. Upsert chapter docs in bounded batches (parallelized snapshot reads)
  let chaptersSaved = 0;
  let skippedOversized = 0;
  const chaptersToSync = project.chapters.slice(0, MAX_CHAPTERS_PER_SYNC);
  const existingChapterSnaps = projectExists
    ? await Promise.all(
        chaptersToSync.map(async (ch) => {
          const chId = toSafeFirestoreId(ch.id, `ch-${ch.number}`);
          const chRef = doc(db, "projects", projectId, "chapters", chId);
          const chPath = `projects/${projectId}/chapters/${chId}`;
          try {
            const chSnap = await getDoc(chRef);
            return {
              chExists: chSnap.exists(),
              existingChData: chSnap.exists() ? (chSnap.data() as CloudChapterDoc) : null,
            };
          } catch (error) {
            handleFirestoreError(error, OperationType.GET, chPath);
            return { chExists: false, existingChData: null };
          }
        }),
      )
    : chaptersToSync.map(() => ({ chExists: false, existingChData: null }));

  const batch = writeBatch(db);
  let pendingWrites = 0;

  for (let i = 0; i < chaptersToSync.length; i++) {
    const ch = chaptersToSync[i];
    const chId = toSafeFirestoreId(ch.id, `ch-${ch.number}`);
    const chRef = doc(db, "projects", projectId, "chapters", chId);
    const { chExists, existingChData } = existingChapterSnaps[i];

    const safePanels = stripForFirestore((ch.panels || []).slice(0, 160));
    const activeRev = (ch.revisions || []).find((r) => r.id === ch.activeRevisionId);
    const rawChPayload = {
      id: chId,
      projectId,
      ownerId,
      number: Math.min(1000, Math.max(0, Math.round(ch.number || 0))),
      title: clampString((ch.title || "").trim() || `الفصل ${ch.number}`, 240),
      status: clampString((ch.status || "").trim() || "planning", 40),
      arcName: clampString(ch.arcName || "", 200),
      standardSize: clampString(ch.standardSize || "", 64),
      coverImageUrl: sanitizeUrlForFirestore(ch.coverImageUrl || ""),
      rawScript: "",
      draftProse: clampString(activeRev?.text || "", 120000),
      plan: clampMapTopKeys(ch.plan, 70),
      panels: safePanels,
      panelCount: safePanels.length,
      updatedAt: now,
    };
    const chPayload = preserveCloudUrlsInChapter(rawChPayload, existingChData);

    if (estimateJsonBytes(chPayload) > FIRESTORE_SAFE_DOC_BYTES) {
      skippedOversized += 1;
      continue;
    }

    if (chExists) {
      batch.set(chRef, chPayload, { merge: true });
    } else {
      batch.set(chRef, { ...chPayload, createdAt: now });
    }
    pendingWrites += 1;
    chaptersSaved += 1;
  }

  if (options?.createSnapshot) {
    const snapId = toSafeFirestoreId(`snap-${Date.now()}`, "snap");
    const snapRef = doc(db, "projects", projectId, "snapshots", snapId);
    const totalPanels = project.chapters.reduce((acc, c) => acc + (c.panels?.length || 0), 0);
    batch.set(snapRef, {
      id: snapId,
      projectId,
      ownerId,
      label: clampString(options.snapshotLabel || `نسخة احتياطية ${new Date().toLocaleString("ar-EG")}`, 200),
      chapterCount: Math.min(500, project.chapters.length),
      panelCount: Math.min(50000, totalPanels),
      createdAt: now,
      updatedAt: now,
    });
    pendingWrites += 1;
  }

  if (pendingWrites > 0) {
    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `projects/${projectId}/chapters`);
    }
  }

  return { chaptersSaved, skippedOversized, bibleSkippedOversized };
}

export async function listCloudProjects(
  user: User,
): Promise<Array<{ id: string; title: string; chapterCount: number; updatedAtLabel: string }>> {
  if (!user.uid) return [];
  const ownerId = toSafeFirestoreId(user.uid, "user");
  const path = "projects";
  try {
    const q = query(collection(db, path), where("ownerId", "==", ownerId), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data() as {
        id?: string;
        title?: string;
        chapterCount?: number;
        updatedAt?: { toDate?: () => Date } | string;
      };
      let updatedAtLabel = "";
      if (data.updatedAt && typeof data.updatedAt === "object" && typeof data.updatedAt.toDate === "function") {
        try {
          updatedAtLabel = data.updatedAt.toDate().toLocaleString("ar-EG", {
            month: "short",
            day: "numeric",
            hour: "2-digit",
            minute: "2-digit",
          });
        } catch {
          updatedAtLabel = "";
        }
      }
      return {
        id: data.id || d.id,
        title: data.title || d.id,
        chapterCount: Number(data.chapterCount || 0),
        updatedAtLabel,
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function loadProjectRootFromCloud(
  user: User,
  projectIdRaw: string,
): Promise<CloudProjectRoot | null> {
  if (!user.uid) return null;
  const projectId = toSafeFirestoreId(projectIdRaw, "project");
  const path = `projects/${projectId}`;
  try {
    const snap = await getDoc(doc(db, "projects", projectId));
    if (!snap.exists()) return null;
    const raw = snap.data() as CloudProjectRoot & { updatedAt?: { toMillis?: () => number } };
    const updatedAtMs =
      raw.updatedAt && typeof raw.updatedAt === "object" && typeof raw.updatedAt.toMillis === "function"
        ? raw.updatedAt.toMillis()
        : undefined;
    return {
      ...raw,
      id: raw.id || projectId,
      ...(typeof updatedAtMs === "number" ? { updatedAtMs } : {}),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function loadProjectBibleFromCloud(
  user: User,
  projectIdRaw: string,
): Promise<CloudBibleDoc | null> {
  if (!user.uid) return null;
  const projectId = toSafeFirestoreId(projectIdRaw, "project");
  const path = `projects/${projectId}/bibles/main`;
  try {
    const snap = await getDoc(doc(db, "projects", projectId, "bibles", "main"));
    if (!snap.exists()) return null;
    return snap.data() as CloudBibleDoc;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function loadProjectChaptersFromCloud(
  user: User,
  projectIdRaw: string,
): Promise<CloudChapterDoc[]> {
  if (!user.uid) return [];
  const ownerId = toSafeFirestoreId(user.uid, "user");
  const projectId = toSafeFirestoreId(projectIdRaw, "project");
  const path = `projects/${projectId}/chapters`;
  try {
    const q = query(collection(db, path), where("ownerId", "==", ownerId), limit(50));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const data = d.data() as CloudChapterDoc;
        return { ...data, id: data.id || d.id };
      })
      .sort((a, b) => (Number(a.number) || 0) - (Number(b.number) || 0));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function tryRestoreProjectFromCloud(
  user: User,
  projectIdRaw: string,
): Promise<CloudProjectRestorePayload | null> {
  if (!user.uid || !user.emailVerified) return null;
  const projectId = toSafeFirestoreId(projectIdRaw, "project");
  const root = await loadProjectRootFromCloud(user, projectId);
  if (!root) return null;
  const [bible, chapters] = await Promise.all([
    loadProjectBibleFromCloud(user, projectId),
    loadProjectChaptersFromCloud(user, projectId),
  ]);
  return { root, bible, chapters };
}

export async function restoreFullProjectFromCloud(
  user: User,
  projectIdRaw: string,
): Promise<CloudProjectRestorePayload> {
  if (!user.uid || !user.emailVerified) {
    throw new Error("يجب تسجيل الدخول بحساب Google موثّق للاسترجاع من السحابة.");
  }
  const payload = await tryRestoreProjectFromCloud(user, projectIdRaw);
  if (!payload) {
    throw new Error("لا توجد نسخة محفوظة لهذا المشروع في السحابة بعد.");
  }
  return payload;
}
