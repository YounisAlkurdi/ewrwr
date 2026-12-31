import { useCallback, useEffect, useRef, useState } from "react";
import { Cloud, CloudCheck, CloudDownload, Loader2, LogOut, RefreshCw, X } from "lucide-react";
import { onAuthStateChanged, signInWithPopup, signOut, type User } from "firebase/auth";
import type { StudioProject } from "../types/studio";
import { auth, googleProvider } from "../lib/firebase";
import {
  collectLocalMediaUrlsFromProject,
  computeCloudSyncFingerprint,
  rewriteProjectMediaUrls,
  toSafeFirestoreId,
  type CloudProjectRestorePayload,
} from "../lib/firebaseSanitize";
import {
  listCloudProjects,
  restoreFullProjectFromCloud,
  saveProjectToCloud,
  syncUserProfile,
} from "../lib/firebaseSync";

export interface CloudRestoreSummary {
  title: string;
  chapters: number;
  panels: number;
  restoredMediaCount?: number;
  changed?: boolean;
  needsCloudPush?: boolean;
  mergedFingerprint?: string;
}

interface CloudSyncButtonProps {
  project: StudioProject;
  serverHydrated: boolean;
  onNotify: (msg: string, isError?: boolean) => void;
  onApplyMediaUrlMap: (projectId: string, urlMap: Record<string, string>) => void;
  onRestoreProject: (
    payload: CloudProjectRestorePayload,
    options?: { silentAutoHydrate?: boolean; targetProjectId?: string },
  ) => CloudRestoreSummary;
}

interface CloudProjectSummary {
  id: string;
  title: string;
  chapterCount: number;
  updatedAtLabel: string;
}

export function CloudSyncButton({
  project,
  serverHydrated,
  onNotify,
  onApplyMediaUrlMap,
  onRestoreProject,
}: CloudSyncButtonProps) {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [autoHydrating, setAutoHydrating] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [loadingList, setLoadingList] = useState(false);
  const [cloudProjects, setCloudProjects] = useState<CloudProjectSummary[]>([]);
  const [cloudinaryActive, setCloudinaryActive] = useState(false);
  const [popoverPos, setPopoverPos] = useState<{ top: number; left: number }>({ top: 56, left: 24 });
  const restoreBtnRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const [autoHydrateRetryTick, setAutoHydrateRetryTick] = useState(0);
  const autoSaveTimerRef = useRef<number | null>(null);
  const retryTimerRef = useRef<number | null>(null);
  const syncingRef = useRef(false);
  const lastSavedKeyRef = useRef<string>("");
  const lastErrorNoticeAtRef = useRef<number>(0);
  const pendingCloudSaveRef = useRef(false);
  const pendingSnapshotRef = useRef(false);
  const autoHydrateRetriesRef = useRef<Map<string, number>>(new Map());
  const autoHydratedSessionsRef = useRef<Set<string>>(new Set());
  const hydratingSessionRef = useRef<string | null>(null);
  const latestProjectRef = useRef<StudioProject>(project);
  latestProjectRef.current = project;
  const onRestoreProjectRef = useRef(onRestoreProject);
  onRestoreProjectRef.current = onRestoreProject;

  useEffect(() => {
    return () => {
      if (autoSaveTimerRef.current) window.clearTimeout(autoSaveTimerRef.current);
      if (retryTimerRef.current) window.clearTimeout(retryTimerRef.current);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    void fetch("/api/media/cloud-status")
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { configured?: boolean } | null) => {
        if (!cancelled && data && typeof data.configured === "boolean") {
          setCloudinaryActive(data.configured);
        }
      })
      .catch(() => {
        // Ignore offline/startup status probe
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (nextUser) {
        void syncUserProfile(nextUser).catch(() => {
          // Structured error logged in handleFirestoreError
        });
      } else {
        setPickerOpen(false);
        setCloudProjects([]);
        autoHydratedSessionsRef.current.clear();
        autoHydrateRetriesRef.current.clear();
        hydratingSessionRef.current = null;
        pendingCloudSaveRef.current = false;
        pendingSnapshotRef.current = false;
        lastSavedKeyRef.current = "";
      }
    });
    return unsub;
  }, []);

  useEffect(() => {
    if (!pickerOpen) return;
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (
        popoverRef.current &&
        !popoverRef.current.contains(target) &&
        restoreBtnRef.current &&
        !restoreBtnRef.current.contains(target)
      ) {
        setPickerOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPickerOpen(false);
    };
    window.addEventListener("mousedown", handleOutside);
    window.addEventListener("keydown", handleKey);
    return () => {
      window.removeEventListener("mousedown", handleOutside);
      window.removeEventListener("keydown", handleKey);
    };
  }, [pickerOpen]);

  const handleSignIn = async () => {
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      if (cred.user) {
        await syncUserProfile(cred.user);
        onNotify(
          `تم تسجيل الدخول السحابي الاحتياطي (${cred.user.displayName || cred.user.email}). الحفظ اليومي يعمل على SQLite v2، والنسخ السحابي يدوي عند الطلب.`,
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "تعذر تسجيل الدخول عبر Google.";
      if (!/popup-closed-by-user|cancelled-popup-request/i.test(msg)) {
        onNotify("تعذر إتمام تسجيل الدخول السحابي — حاول مرة أخرى.", true);
      }
    }
  };

  const handleSignOut = async () => {
    try {
      await signOut(auth);
      onNotify("تم تسجيل الخروج من المزامنة السحابية.");
    } catch {
      onNotify("تعذر تسجيل الخروج الآن.", true);
    }
  };

  const runCloudSave = useCallback(
    async (withSnapshot: boolean) => {
      if (!user || restoring) return;
      if (syncingRef.current) {
        pendingCloudSaveRef.current = true;
        if (withSnapshot) pendingSnapshotRef.current = true;
        return;
      }
      if (retryTimerRef.current) {
        window.clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
      syncingRef.current = true;
      setSyncing(true);
      let shouldRunQueued = false;
      let queuedSnapshot = false;
      try {
        const snapshotProject = latestProjectRef.current;
        let projectToSave = snapshotProject;
        let uploadedImages = 0;

        if (cloudinaryActive) {
          const localUrls = collectLocalMediaUrlsFromProject(snapshotProject);
          if (localUrls.length > 0) {
            try {
              const syncResp = await fetch("/api/media/sync-cloudinary", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ urls: localUrls }),
              });
              if (syncResp.ok) {
                const syncData = (await syncResp.json()) as {
                  configured?: boolean;
                  uploadedMap?: Record<string, string>;
                  uploadedCount?: number;
                };
                const urlMap = syncData.uploadedMap || {};
                if (Object.keys(urlMap).length > 0) {
                  projectToSave = rewriteProjectMediaUrls(snapshotProject, urlMap).project;
                  onApplyMediaUrlMap(snapshotProject.id, urlMap);
                  uploadedImages = Number(syncData.uploadedCount || Object.keys(urlMap).length);
                }
              }
            } catch {
              // Proceed with Firestore metadata save even if optional image sync fails
            }
          }
        }

        const savedFingerprint = computeCloudSyncFingerprint(projectToSave);
        const res = await saveProjectToCloud(user, projectToSave, {
          createSnapshot: withSnapshot,
        });
        lastSavedKeyRef.current = savedFingerprint;
        if (res.bibleSkippedOversized) {
          onNotify("تنبيه: حجم بيانات الشخصيات والمعالم تجاوز الحد الآمن للمزامنة السحابية — احتفظ بنسخة احتياطية محلية (ZIP).", true);
        } else if (withSnapshot) {
          const skipNote =
            res.skippedOversized > 0 ? ` (تخطي ${res.skippedOversized} فصل كبير جدًا)` : "";
          const imgNote = uploadedImages > 0 ? ` · رُفعت ${uploadedImages} صورة إلى Cloudinary` : "";
          onNotify(`تم حفظ نسخة احتياطية يدوية (${res.chaptersSaved} فصول${imgNote})${skipNote}.`);
        }
        // Only drain queue if user made new edits or clicked manual save during flight
        if (pendingCloudSaveRef.current || computeCloudSyncFingerprint(latestProjectRef.current) !== savedFingerprint) {
          shouldRunQueued = true;
          queuedSnapshot = pendingSnapshotRef.current;
          pendingCloudSaveRef.current = false;
          pendingSnapshotRef.current = false;
        }
      } catch (err) {
        lastSavedKeyRef.current = "";
        const nowMs = Date.now();
        if (withSnapshot || nowMs - lastErrorNoticeAtRef.current > 30000) {
          lastErrorNoticeAtRef.current = nowMs;
          onNotify(err instanceof Error ? err.message : "تعذر الحفظ السحابي — ستتم إعادة المحاولة تلقائيًا.", true);
        }
        retryTimerRef.current = window.setTimeout(() => {
          retryTimerRef.current = null;
          pendingCloudSaveRef.current = true;
          void runCloudSave(false);
        }, 12000);
      } finally {
        syncingRef.current = false;
        setSyncing(false);
        if (shouldRunQueued) {
          window.setTimeout(() => {
            void runCloudSave(queuedSnapshot);
          }, 300);
        }
      }
    },
    [user, restoring, cloudinaryActive, onApplyMediaUrlMap, onNotify],
  );

  const loadCloudList = useCallback(async () => {
    if (!user) return;
    setLoadingList(true);
    try {
      const items = await listCloudProjects(user);
      setCloudProjects(items);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "تعذر جلب قائمة المشاريع السحابية.", true);
    } finally {
      setLoadingList(false);
    }
  }, [user, onNotify]);

  const handleOpenRestorePicker = () => {
    if (!user || restoring) return;
    if (pickerOpen) {
      setPickerOpen(false);
      return;
    }
    if (restoreBtnRef.current) {
      const rect = restoreBtnRef.current.getBoundingClientRect();
      const panelWidth = 288;
      const clampedLeft = Math.max(12, Math.min(window.innerWidth - panelWidth - 12, rect.left));
      setPopoverPos({
        top: rect.bottom + 8,
        left: clampedLeft,
      });
    }
    setPickerOpen(true);
    void loadCloudList();
  };

  const handleRestoreSelected = async (targetProjectId: string) => {
    if (!user || restoring) return;
    setRestoring(true);
    try {
      const payload = await restoreFullProjectFromCloud(user, targetProjectId);
      const summary = onRestoreProjectRef.current(payload);
      const sessionKey = `${user.uid}:${toSafeFirestoreId(targetProjectId, "project")}`;
      autoHydratedSessionsRef.current.add(sessionKey);
      if (summary.mergedFingerprint) {
        lastSavedKeyRef.current = summary.mergedFingerprint;
      }
      setPickerOpen(false);
      onNotify(
        `تم استرجاع «${summary.title}» من السحابة (${summary.chapters} فصول · ${summary.panels} لوحة) مع الحفاظ على صورك.`,
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "تعذر استرجاع المشروع من السحابة.", true);
    } finally {
      setRestoring(false);
    }
  };

  // Stage 1 isolation: legacy Firebase sync is manual backup/restore only so it can never
  // silently merge or overwrite the single source of truth (SQLite v2).
  useEffect(() => {
    void autoHydrateRetryTick;
    setAutoHydrating(false);
  }, [autoHydrateRetryTick]);

  if (!authReady) return null;

  if (!user) {
    return (
      <button
        type="button"
        onClick={() => void handleSignIn()}
        className="inline-flex items-center gap-1.5 hover:text-ink transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        title="تسجيل الدخول بحساب Google للمزامنة التلقائية الدائمة للنصوص والصور"
      >
        <Cloud className="w-3.5 h-3.5" />
        <span>حفظ سحابي</span>
      </button>
    );
  }

  const activeSafeId = toSafeFirestoreId(project.id, "project");
  const isBusy = syncing || restoring || autoHydrating;

  return (
    <div className="inline-flex items-center gap-2 shrink-0">
      <button
        type="button"
        disabled={syncing || restoring}
        onClick={() => void runCloudSave(true)}
        className="inline-flex items-center gap-1 hover:text-ink text-accent transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
        title={`نسخ احتياطي سحابي يدوي (${user.email || ""})${cloudinaryActive ? " · Cloudinary مفعّل للصور" : ""} — الحفظ الأساسي في SQLite v2`}
      >
        {isBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CloudCheck className="w-3.5 h-3.5" />}
        <span>{syncing ? "جارٍ النسخ..." : "نسخ سحابي"}</span>
      </button>
      <button
        ref={restoreBtnRef}
        type="button"
        disabled={restoring}
        onClick={handleOpenRestorePicker}
        aria-expanded={pickerOpen}
        className="inline-flex items-center gap-1 hover:text-ink text-muted transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
        title="استرجاع مشروع محفوظ من السحابة مع الحفاظ على الصور المحلية"
      >
        {restoring ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CloudDownload className="w-3.5 h-3.5" />}
        <span>استرجاع</span>
      </button>
      <button
        type="button"
        onClick={() => void handleSignOut()}
        aria-label="تسجيل الخروج السحابي"
        title="تسجيل الخروج السحابي"
        className="p-1 rounded hover:bg-subtle text-muted hover:text-ink cursor-pointer shrink-0"
      >
        <LogOut className="w-3 h-3" />
      </button>

      {pickerOpen && (
        <div
          ref={popoverRef}
          dir="rtl"
          style={{ top: popoverPos.top, left: popoverPos.left }}
          className="fixed z-[120] w-72 rounded-xl border border-line bg-sheet shadow-xl p-3 text-right"
        >
          <div className="flex items-center justify-between gap-2 pb-2 mb-2 border-b border-line">
            <span className="text-xs font-bold text-ink">استرجاع من السحابة</span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => void loadCloudList()}
                disabled={loadingList}
                aria-label="تحديث القائمة السحابية"
                className="p-1 rounded hover:bg-subtle text-muted hover:text-ink cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingList ? "animate-spin" : ""}`} />
              </button>
              <button
                type="button"
                onClick={() => setPickerOpen(false)}
                aria-label="إغلاق"
                className="p-1 rounded hover:bg-subtle text-muted hover:text-ink cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {loadingList ? (
            <div className="py-5 flex items-center justify-center gap-2 text-xs text-muted">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>جارٍ جلب نسخك السحابية...</span>
            </div>
          ) : cloudProjects.length === 0 ? (
            <div className="py-4 text-center text-xs text-muted">
              لا توجد مشاريع محفوظة في السحابة بعد. اضغط «حفظ الآن» أولاً.
            </div>
          ) : (
            <div className="max-h-60 overflow-y-auto space-y-1.5">
              {cloudProjects.map((cp) => {
                const isCurrent = toSafeFirestoreId(cp.id, "project") === activeSafeId;
                return (
                  <button
                    key={cp.id}
                    type="button"
                    disabled={restoring}
                    onClick={() => void handleRestoreSelected(cp.id)}
                    className={`w-full text-right px-2.5 py-2 rounded-lg border transition-colors cursor-pointer disabled:opacity-50 ${
                      isCurrent
                        ? "border-accent/40 bg-accent/10 hover:bg-accent/15"
                        : "border-line bg-paper hover:bg-subtle"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-ink truncate">{cp.title}</span>
                      {isCurrent && (
                        <span className="text-[10px] font-medium text-accent shrink-0">الحالي</span>
                      )}
                    </div>
                    <div className="mt-0.5 flex items-center justify-between gap-2 text-[10px] text-muted">
                      <span>{cp.chapterCount} فصول</span>
                      {cp.updatedAtLabel && <span>{cp.updatedAtLabel}</span>}
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          <div className="mt-2.5 pt-2 border-t border-line space-y-1 text-[10px] leading-relaxed text-muted">
            <p className={cloudinaryActive ? "text-emerald-600 dark:text-emerald-400 font-medium" : ""}>
              {cloudinaryActive
                ? "✓ تخزين الصور الدائم (Cloudinary) مفعّل."
                : "الصور محلية حاليًا — أضف مفاتيح Cloudinary في Secrets لحفظ الصور دائمًا."}
            </p>
            <p>
              تُسترجع النصوص والشخصيات والملابس ومخطط الألوان والفقاعات بلغتيها، مع الحفاظ على صورك.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
