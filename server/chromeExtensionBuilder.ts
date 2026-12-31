import JSZip from "jszip";

export async function buildGeminiBridgeExtensionZip(options: {
  studioOrigin: string;
  pairingToken: string;
}): Promise<Buffer> {
  const zip = new JSZip();
  const originClean = (options.studioOrigin || "http://localhost:3000").replace(/\/+$/, "");

  const manifest = {
    manifest_version: 3,
    name: "Sifr Universal Web Bridge (5-Click Macro)",
    version: "2.3.0",
    description:
      "يربط استوديو سِفر للمانهوا بأي موقع توليد صور (Gemini و Whisk و Grok وغيرها) عبر ماكرو معايرة من 5 نقرات مع تسريع MutationObserver وحفظ الحالة.",
    permissions: ["storage", "tabs", "scripting", "alarms", "downloads"],
    host_permissions: [
      "https://*/*",
      "http://*/*",
      `${originClean}/*`,
    ],
    background: {
      service_worker: "background.js",
    },
    action: {
      default_popup: "popup.html",
      default_title: "جسر سِفر الشامل",
    },
    content_scripts: [
      {
        matches: ["https://gemini.google.com/*", "https://labs.google/*"],
        js: ["content-gemini.js"],
        run_at: "document_idle",
      },
    ],
  };

  const popupHtml = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <title>جسر سِفر الشامل</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; width: 372px; margin: 0; padding: 14px; background: #0e0f12; color: #f4f1ea; }
    h1 { font-size: 14px; margin: 0 0 8px; color: #f59e0b; display: flex; justify-content: space-between; align-items: center; }
    .ver { font-size: 10px; color: #a1a1aa; font-weight: 500; }
    label { display: block; font-size: 11px; color: #a1a1aa; margin: 8px 0 4px; }
    input, select { width: 100%; box-sizing: border-box; padding: 7px 9px; border-radius: 6px; border: 1px solid #27272a; background: #18181b; color: #f4f1ea; font-size: 12px; }
    .presets { display: flex; gap: 5px; margin-top: 5px; flex-wrap: wrap; }
    .preset-btn { flex: 0 0 auto; padding: 4px 8px; font-size: 10.5px; border-radius: 5px; background: #27272a; color: #e4e4e7; border: 1px solid #3f3f46; cursor: pointer; }
    .preset-btn:hover { background: #3f3f46; }
    .check-row { display: flex; align-items: center; gap: 7px; margin-top: 8px; font-size: 11.5px; color: #e4e4e7; }
    .check-row input { width: auto; }
    .row { display: flex; gap: 7px; margin-top: 8px; }
    button { flex: 1; padding: 8px 9px; border-radius: 6px; border: 0; cursor: pointer; font-weight: 600; font-size: 11.5px; }
    .primary { background: #f59e0b; color: #0e0f12; }
    .secondary { background: #27272a; color: #f4f1ea; }
    .accent { background: #0284c7; color: #ffffff; }
    .emerald { background: #059669; color: #ffffff; }
    .warn { background: #b45309; color: #ffffff; }
    .danger { background: #991b1b; color: #ffffff; }
    .status { margin-top: 10px; padding: 9px; border-radius: 8px; background: #18181b; border: 1px solid #27272a; font-size: 11px; line-height: 1.6; }
  </style>
</head>
<body>
  <h1><span>جسر سِفر الشامل (أي موقع AI)</span><span class="ver">v2.3.0 Turbo</span></h1>
  <label>رابط الاستوديو</label>
  <input id="studioUrl" type="url" placeholder="https://..." />
  <label>رمز الإقران (Pairing Token)</label>
  <input id="pairingToken" type="password" placeholder="sifr_br_..." />
  <label>الموقع المستهدف لالتقاط الماكرو</label>
  <input id="targetUrl" type="url" placeholder="https://gemini.google.com/image" />
  <div class="presets">
    <button type="button" class="preset-btn" data-url="https://gemini.google.com/image">Gemini Image</button>
    <button type="button" class="preset-btn" data-url="https://labs.google/fx/tools/whisk">Google Whisk</button>
    <button type="button" class="preset-btn" data-url="https://labs.google/fx/tools/flow">Google Flow</button>
    <button type="button" class="preset-btn" data-url="https://grok.com/imagine">Grok Imagine</button>
  </div>
  <label>وضع التقاط النتيجة</label>
  <select id="captureMode">
    <option value="auto">تلقائي (مراقب التنزيلات + الصفحة)</option>
    <option value="downloads-watch">مراقب التنزيلات فقط (الضغط على زر Download)</option>
    <option value="dom-image">التقاط الصورة من الصفحة مباشرة (DOM)</option>
  </select>
  <label class="check-row">
    <input id="autoDownloadKit" type="checkbox" />
    <span>تنزيل حقيبة مراجع اللوحة والسكربت تلقائياً (Sifr-Panels/)</span>
  </label>
  <label class="check-row">
    <input id="backgroundMode" type="checkbox" checked />
    <span>وضع الخلفية الصامت (بدون خطف التبويب)</span>
  </label>
  <label class="check-row">
    <input id="resetChatOnProjectSwitch" type="checkbox" checked />
    <span>محادثة جديدة تلقائياً عند تبديل العمل</span>
  </label>
  <label>اسم هذا الملف الشخصي</label>
  <input id="workerLabel" type="text" placeholder="حساب المتصفح الرئيسي" />
  <div class="row">
    <button id="saveBtn" class="secondary">حفظ الإعدادات</button>
    <button id="toggleBtn" class="primary">تفعيل الاستماع</button>
  </div>
  <div class="row">
    <button id="calibrateBtn" class="accent">معايرة الموقع المفتوح (5 نقرات)</button>
  </div>
  <div class="row">
    <button id="captureDlBtn" class="emerald">التقاط آخر تنزيل</button>
    <button id="captureBtn" class="secondary">التقاط من الصفحة</button>
  </div>
  <div class="row">
    <button id="openTargetBtn" class="secondary">فتح الموقع المستهدف</button>
    <button id="switchAcctBtn" class="secondary">تبديل حساب جمناي</button>
  </div>
  <div class="row">
    <button id="resetQueueBtn" class="warn">تصفير الطابور</button>
    <button id="stopResetBtn" class="danger">إيقاف وتصفير الكل</button>
  </div>
  <div id="statusBox" class="status">جارٍ فحص الحالة...</div>
  <script src="popup.js"></script>
</body>
</html>`;

  const popupJs = `const DEFAULT_URL = ${JSON.stringify(originClean)};
const DEFAULT_TOKEN = ${JSON.stringify(options.pairingToken)};

const studioUrlInput = document.getElementById("studioUrl");
const tokenInput = document.getElementById("pairingToken");
const targetUrlInput = document.getElementById("targetUrl");
const captureModeSelect = document.getElementById("captureMode");
const autoDownloadKitInput = document.getElementById("autoDownloadKit");
const backgroundModeInput = document.getElementById("backgroundMode");
const resetChatOnSwitchInput = document.getElementById("resetChatOnProjectSwitch");
const labelInput = document.getElementById("workerLabel");
const saveBtn = document.getElementById("saveBtn");
const toggleBtn = document.getElementById("toggleBtn");
const calibrateBtn = document.getElementById("calibrateBtn");
const captureDlBtn = document.getElementById("captureDlBtn");
const captureBtn = document.getElementById("captureBtn");
const switchAcctBtn = document.getElementById("switchAcctBtn");
const openTargetBtn = document.getElementById("openTargetBtn");
const resetQueueBtn = document.getElementById("resetQueueBtn");
const stopResetBtn = document.getElementById("stopResetBtn");
const statusBox = document.getElementById("statusBox");

function setStatusText(msg) {
  statusBox.textContent = msg;
}

async function callViaBackground(type, payload = {}) {
  return await chrome.runtime.sendMessage({ type, ...payload });
}

document.querySelectorAll(".preset-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    targetUrlInput.value = btn.getAttribute("data-url") || "https://gemini.google.com/image";
  });
});

async function loadConfig() {
  const data = await chrome.storage.local.get([
    "studioUrl",
    "pairingToken",
    "workerLabel",
    "enabled",
    "targetUrl",
    "captureMode",
    "autoDownloadPanelKit",
    "backgroundMode",
    "resetChatOnProjectSwitch",
  ]);
  studioUrlInput.value = data.studioUrl || DEFAULT_URL;
  tokenInput.value = data.pairingToken || DEFAULT_TOKEN;
  targetUrlInput.value = data.targetUrl || "https://gemini.google.com/image";
  captureModeSelect.value = data.captureMode || "auto";
  autoDownloadKitInput.checked = Boolean(data.autoDownloadPanelKit);
  backgroundModeInput.checked = data.backgroundMode !== false;
  resetChatOnSwitchInput.checked = data.resetChatOnProjectSwitch !== false;
  labelInput.value = data.workerLabel || "حساب المتصفح الرئيسي";
  toggleBtn.textContent = data.enabled !== false ? "إيقاف الاستماع" : "تفعيل الاستماع";
  refreshServerStatus();
}

async function persistPopupFields(extra = {}) {
  const studioUrl = studioUrlInput.value.trim().replace(/\\/+$/, "");
  const targetUrl = targetUrlInput.value.trim() || "https://gemini.google.com/image";
  const captureMode = captureModeSelect.value || "auto";
  const autoDownloadPanelKit = Boolean(autoDownloadKitInput.checked);
  const backgroundMode = Boolean(backgroundModeInput.checked);
  const resetChatOnProjectSwitch = Boolean(resetChatOnSwitchInput.checked);
  await chrome.storage.local.set({
    studioUrl,
    pairingToken: tokenInput.value.trim(),
    workerLabel: labelInput.value.trim() || "حساب المتصفح",
    targetUrl,
    captureMode,
    autoDownloadPanelKit,
    backgroundMode,
    resetChatOnProjectSwitch,
    ...extra,
  });
  await callViaBackground("SIFR_SAVE_SELECTORS", {
    selectors: {
      targetUrl,
      captureMode,
      autoDownloadPanelKit,
    },
  });
}

async function refreshServerStatus() {
  const studioUrl = studioUrlInput.value.trim().replace(/\\/+$/, "");
  const token = tokenInput.value.trim();
  if (!studioUrl || !token) {
    setStatusText("أدخل رابط الاستوديو ورمز الإقران.");
    return;
  }
  const res = await callViaBackground("SIFR_GET_STATUS");
  if (!res || !res.ok) {
    setStatusText("تعذر الاتصال بالاستوديو: " + (res?.error || "تأكد أن الاستوديو مفتوح ورمز الإقران صحيح."));
    return;
  }
  const st = res.data;
  if (st.selectors) {
    if (!targetUrlInput.value.trim() && st.selectors.targetUrl) targetUrlInput.value = st.selectors.targetUrl;
  }
  const macroHosts = st.selectors?.siteMacros ? Object.keys(st.selectors.siteMacros) : [];
  const macroSummary = macroHosts.length > 0 ? (" | مواقع معايرة: " + macroHosts.join("، ")) : "";
  const selInfo = st.selectors ? (" | v" + st.selectors.version + macroSummary) : "";
  const pollLine = res.lastPollError ? ("\\nتنبيه الاتصال: " + res.lastPollError) : "";
  const stateLine = st.quotaPaused
    ? "متوقف مؤقتاً بسبب الحصة (" + (st.quotaReason || "بدّل الحساب") + ")" + pollLine
    : "جاهز — انتظار: " + (st.counts?.pending || 0) + " | قيد التوليد: " + (st.counts?.claimed || 0) + " | مكتمل: " + (st.counts?.completed || 0) + selInfo + pollLine;
  setStatusText(stateLine);
}

saveBtn.addEventListener("click", async () => {
  await persistPopupFields();
  await refreshServerStatus();
});

toggleBtn.addEventListener("click", async () => {
  const cur = await chrome.storage.local.get(["enabled"]);
  const next = cur.enabled === false;
  await persistPopupFields({ enabled: next });
  toggleBtn.textContent = next ? "إيقاف الاستماع" : "تفعيل الاستماع";
  chrome.runtime.sendMessage({ type: "SIFR_POLL_NOW" });
});

calibrateBtn.addEventListener("click", async () => {
  const res = await callViaBackground("SIFR_START_CALIBRATION");
  if (res?.ok) {
    setStatusText("انقر بالترتيب على: 1) زر الرفع (+)، 2) مربع الكتابة، 3) زر الإرسال، 4) زر القائمة (...)، 5) زر التنزيل Download.");
    window.close();
  } else {
    setStatusText(res?.error || "افتح تبويب موقع التوليد أولاً ثم أعد الضغط.");
  }
});

captureDlBtn.addEventListener("click", async () => {
  setStatusText("جارٍ قراءة آخر صورة مكتملة من مجلد التنزيلات...");
  const res = await callViaBackground("SIFR_CAPTURE_LATEST_DOWNLOAD");
  if (res?.ok) {
    setStatusText("تم إرسال آخر صورة منزّلة للاستوديو بنجاح!");
  } else {
    setStatusText(res?.error || "تعذّر التقاط آخر صورة منزّلة.");
  }
});

captureBtn.addEventListener("click", async () => {
  const res = await callViaBackground("SIFR_TRIGGER_CAPTURE");
  if (res?.ok) {
    setStatusText("تم إرسال أمر التقاط أحدث صورة ظاهرة في التبويب المفتوح.");
  } else {
    setStatusText(res?.error || "افتح تبويب موقع التوليد أولاً.");
  }
});

switchAcctBtn.addEventListener("click", async () => {
  const res = await callViaBackground("SIFR_RESUME_QUEUE");
  const nextIdx = typeof res?.suggestedAuthUserIndex === "number" ? res.suggestedAuthUserIndex : 1;
  await chrome.tabs.create({ url: "https://gemini.google.com/image?authuser=" + nextIdx });
  chrome.runtime.sendMessage({ type: "SIFR_POLL_NOW" });
  await refreshServerStatus();
});

openTargetBtn.addEventListener("click", async () => {
  const url = targetUrlInput.value.trim() || "https://gemini.google.com/image";
  await chrome.tabs.create({ url, active: true });
});

resetQueueBtn.addEventListener("click", async () => {
  setStatusText("جارٍ تصفير الطابور ومسح المهام العالقة...");
  const res = await callViaBackground("SIFR_RESET_QUEUE", { stopListening: false });
  if (res?.ok) {
    setStatusText("تم تصفير الطابور (" + (res.clearedCount || 0) + " مهمة) — جاهز لجلسة نظيفة.");
  } else {
    setStatusText(res?.error || "تعذّر تصفير الطابور.");
  }
});

stopResetBtn.addEventListener("click", async () => {
  setStatusText("جارٍ إيقاف الجسر وتصفير الطابور بالكامل...");
  const res = await callViaBackground("SIFR_RESET_QUEUE", { stopListening: true });
  toggleBtn.textContent = "تفعيل الاستماع";
  if (res?.ok) {
    setStatusText("تم إيقاف الجسر وتصفير الطابور بالكامل (" + (res.clearedCount || 0) + " مهمة).");
  } else {
    setStatusText("تم إيقاف الجسر محلياً" + (res?.error ? ": " + res.error : "."));
  }
});

loadConfig();`;

  const backgroundJs = `const DEFAULT_URL = ${JSON.stringify(originClean)};
const DEFAULT_TOKEN = ${JSON.stringify(options.pairingToken)};
let busyPolling = false;
let lastActiveJobId = null;
let lastProjectId = null;
let lastJobStartedAt = 0;
let lastCaptureMode = "auto";
let jobsOnCurrentChat = 0;
let lastPollAttemptAt = 0;
let cacheLoaded = false;
const activeJobsByTabId = {};
const completedJobIds = new Set();
const exportedDownloadIds = new Set();

let keepAliveTimer = null;

async function loadPersistedBridgeCache() {
  if (cacheLoaded) return;
  cacheLoaded = true;
  try {
    const saved = await chrome.storage.local.get([
      "completedJobIdsCache",
      "jobsOnCurrentChat",
      "lastProjectId",
    ]);
    if (Array.isArray(saved.completedJobIdsCache)) {
      for (const id of saved.completedJobIdsCache.slice(-120)) {
        if (typeof id === "string" && id) completedJobIds.add(id);
      }
    }
    if (typeof saved.jobsOnCurrentChat === "number" && Number.isFinite(saved.jobsOnCurrentChat)) {
      jobsOnCurrentChat = Math.max(0, saved.jobsOnCurrentChat);
    }
    if (typeof saved.lastProjectId === "string" && saved.lastProjectId) {
      lastProjectId = saved.lastProjectId;
    }
  } catch {}
}

async function persistCompletedJobId(jobId) {
  if (!jobId) return;
  completedJobIds.add(jobId);
  const ring = Array.from(completedJobIds).slice(-120);
  completedJobIds.clear();
  for (const id of ring) completedJobIds.add(id);
  try {
    await chrome.storage.local.set({
      completedJobIdsCache: ring,
      jobsOnCurrentChat,
    });
  } catch {}
}

function ensureFastPollLoop() {
  if (!keepAliveTimer) {
    keepAliveTimer = setInterval(() => {
      void pollNextJob();
    }, 1800);
  }
}

async function syncDefaultsIfPackageUpdated() {
  const existing = await chrome.storage.local.get([
    "studioUrl",
    "pairingToken",
    "installedDefaultUrl",
    "installedDefaultToken",
    "enabled",
    "backgroundMode",
    "resetChatOnProjectSwitch",
  ]);
  const patch = {};
  if (!existing.studioUrl || existing.installedDefaultUrl !== DEFAULT_URL) {
    patch.studioUrl = DEFAULT_URL;
    patch.installedDefaultUrl = DEFAULT_URL;
  }
  if (!existing.pairingToken || existing.installedDefaultToken !== DEFAULT_TOKEN) {
    patch.pairingToken = DEFAULT_TOKEN;
    patch.installedDefaultToken = DEFAULT_TOKEN;
  }
  if (typeof existing.enabled !== "boolean") {
    patch.enabled = true;
  }
  if (typeof existing.backgroundMode !== "boolean") {
    patch.backgroundMode = true;
  }
  if (typeof existing.resetChatOnProjectSwitch !== "boolean") {
    patch.resetChatOnProjectSwitch = true;
  }
  if (Object.keys(patch).length > 0) {
    await chrome.storage.local.set(patch);
  }
}

chrome.runtime.onInstalled.addListener(async () => {
  await syncDefaultsIfPackageUpdated();
  chrome.alarms.create("sifrBridgePoll", { delayInMinutes: 0.1, periodInMinutes: 0.5 });
  ensureFastPollLoop();
  void syncRemoteSelectors();
  void pollNextJob();
});

chrome.runtime.onStartup.addListener(async () => {
  await syncDefaultsIfPackageUpdated();
  chrome.alarms.create("sifrBridgePoll", { delayInMinutes: 0.1, periodInMinutes: 0.5 });
  ensureFastPollLoop();
  void pollNextJob();
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "sifrBridgePoll") {
    ensureFastPollLoop();
    void pollNextJob();
  }
});

ensureFastPollLoop();
void syncDefaultsIfPackageUpdated().then(() => pollNextJob());

chrome.downloads.onChanged.addListener((delta) => {
  if (delta?.state?.current === "complete") {
    if (exportedDownloadIds.has(delta.id)) return;
    void handleCompletedDownload(delta.id);
  }
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === "SIFR_PING_WAKE") {
    ensureFastPollLoop();
    if (!busyPolling && Date.now() - lastPollAttemptAt >= 3500) {
      void pollNextJob();
    }
    sendResponse({ ok: true });
    return false;
  }
  if (msg?.type === "SIFR_POLL_NOW") {
    void pollNextJob().then(() => sendResponse({ ok: true }));
    return true;
  }
  if (msg?.type === "SIFR_GET_STATUS") {
    void getStudioStatus().then((res) => sendResponse(res));
    return true;
  }
  if (msg?.type === "SIFR_RESUME_QUEUE") {
    void resumeStudioQueue().then((res) => sendResponse(res));
    return true;
  }
  if (msg?.type === "SIFR_RESET_QUEUE") {
    void resetBridgeQueue(Boolean(msg.stopListening)).then((res) => sendResponse(res));
    return true;
  }
  if (msg?.type === "SIFR_SAVE_SELECTORS") {
    void pushCalibratedSelectors(msg.selectors || {}).then((res) => sendResponse(res));
    return true;
  }
  if (msg?.type === "SIFR_SYNC_SELECTORS") {
    void syncRemoteSelectors().then((res) => sendResponse(res));
    return true;
  }
  if (msg?.type === "SIFR_START_CALIBRATION") {
    void sendToActiveOrTargetTab({ type: "SIFR_ENTER_CALIBRATION" }, true).then((res) => sendResponse(res));
    return true;
  }
  if (msg?.type === "SIFR_TRIGGER_CAPTURE") {
    void sendToActiveOrTargetTab({ type: "SIFR_CAPTURE_LATEST_IMAGE", jobId: lastActiveJobId }, true).then((res) => sendResponse(res));
    return true;
  }
  if (msg?.type === "SIFR_CAPTURE_LATEST_DOWNLOAD") {
    void captureLatestImageDownload(msg.jobId || lastActiveJobId).then((res) => sendResponse(res));
    return true;
  }
  if (msg?.type === "SIFR_CHECK_JOB_DONE") {
    void loadPersistedBridgeCache().then(() => {
      sendResponse({ ok: true, done: completedJobIds.has(msg.jobId || lastActiveJobId) });
    });
    return true;
  }
  if (msg?.type === "SIFR_JOB_RESULT") {
    void submitJobResult(msg).then((res) => sendResponse(res));
    return true;
  }
  if (msg?.type === "SIFR_JOB_FAIL") {
    void reportJobFail(msg).then((res) => sendResponse(res));
    return true;
  }
  if (msg?.type === "SIFR_BG_FETCH_IMAGE" && msg.url) {
    void fetchImageUrlAsDataUrlFromBackground(msg.url).then((res) => sendResponse(res));
    return true;
  }
  if (msg?.type === "SIFR_QUOTA_HIT") {
    void reportQuotaHit(msg).then((res) => sendResponse(res));
    return true;
  }
  return false;
});

async function getCfg() {
  const cfg = await chrome.storage.local.get([
    "studioUrl",
    "pairingToken",
    "workerLabel",
    "enabled",
    "cachedSelectors",
    "targetUrl",
    "captureMode",
    "autoDownloadPanelKit",
    "backgroundMode",
    "resetChatOnProjectSwitch",
  ]);
  return {
    studioUrl: (cfg.studioUrl || DEFAULT_URL).replace(/\\/+$/, ""),
    token: cfg.pairingToken || DEFAULT_TOKEN,
    workerLabel: cfg.workerLabel || "Chrome Universal Bridge",
    enabled: cfg.enabled !== false,
    cachedSelectors: cfg.cachedSelectors || null,
    targetUrl: cfg.targetUrl || cfg.cachedSelectors?.targetUrl || "https://gemini.google.com/image",
    captureMode: cfg.captureMode || cfg.cachedSelectors?.captureMode || "auto",
    autoDownloadPanelKit:
      typeof cfg.autoDownloadPanelKit === "boolean"
        ? cfg.autoDownloadPanelKit
        : Boolean(cfg.cachedSelectors?.autoDownloadPanelKit),
    backgroundMode: cfg.backgroundMode !== false,
    resetChatOnProjectSwitch: cfg.resetChatOnProjectSwitch !== false,
  };
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode.apply(null, Array.from(chunk));
  }
  return btoa(binary);
}

function isImageDownloadItem(item) {
  if (!item) return false;
  const fname = (item.filename || "").toLowerCase();
  if (fname.includes("sifr-panels")) return false;
  const mime = (item.mime || "").toLowerCase();
  if (mime.startsWith("image/")) return true;
  return /\\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(fname);
}

function inferImageMime(item, fetchedMime) {
  if (fetchedMime && fetchedMime.startsWith("image/")) return fetchedMime;
  if (item?.mime && item.mime.startsWith("image/")) return item.mime;
  const fname = (item?.filename || "").toLowerCase();
  if (fname.endsWith(".jpg") || fname.endsWith(".jpeg")) return "image/jpeg";
  if (fname.endsWith(".webp")) return "image/webp";
  return "image/png";
}

async function downloadItemToDataUrl(item) {
  const candidates = [];
  if (item.url && /^https?:\\/\\//i.test(item.url)) candidates.push(item.url);
  if (item.finalUrl && /^https?:\\/\\//i.test(item.finalUrl) && item.finalUrl !== item.url) {
    candidates.push(item.finalUrl);
  }
  if (item.url && /^data:image\\//i.test(item.url)) {
    return item.url;
  }
  if (item.filename) {
    const normalized = item.filename.replace(/\\\\/g, "/");
    candidates.push(normalized.startsWith("/") ? "file://" + normalized : "file:///" + normalized);
  }

  let lastErr = null;
  for (const url of candidates) {
    try {
      const resp = await fetch(url);
      if (!resp.ok) continue;
      const buf = await resp.arrayBuffer();
      if (!buf || buf.byteLength < 500) continue;
      const mime = inferImageMime(item, resp.headers.get("content-type"));
      return "data:" + mime + ";base64," + arrayBufferToBase64(buf);
    } catch (err) {
      lastErr = err;
    }
  }
  throw new Error(
    "تعذر قراءة الملف المنزل محلياً (" +
      String(lastErr?.message || lastErr || "file access denied") +
      "). فعّل «Allow access to file URLs» في إعدادات الإضافة أو التقط الصورة يدوياً."
  );
}

async function fetchImageUrlAsDataUrlFromBackground(url) {
  try {
    const cleanUrl = String(url || "").trim();
    if (!/^https?:\\/\\//i.test(cleanUrl)) {
      return { ok: false, error: "Unsupported non-HTTP image URL for background fetch" };
    }
    let resp = await fetch(cleanUrl, { credentials: "include" }).catch(() => null);
    if (!resp || !resp.ok) {
      resp = await fetch(cleanUrl, { credentials: "omit" });
    }
    if (!resp.ok) {
      return { ok: false, error: "HTTP " + resp.status };
    }
    const buf = await resp.arrayBuffer();
    if (!buf || buf.byteLength < 512) return { ok: false, error: "Empty image buffer" };
    const mime = inferImageMime(null, resp.headers.get("content-type"));
    return { ok: true, dataUrl: "data:" + mime + ";base64," + arrayBufferToBase64(buf) };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}

function resolveMostRecentPendingDownloadJob() {
  const now = Date.now();
  const candidates = Object.values(activeJobsByTabId)
    .filter((entry) => entry && entry.jobId && !completedJobIds.has(entry.jobId) && entry.captureMode !== "dom-image" && now - entry.startedAt <= 300_000)
    .sort((a, b) => b.startedAt - a.startedAt);
  if (candidates.length > 0) return { jobId: candidates[0].jobId, startedAt: candidates[0].startedAt };
  if (lastActiveJobId && !completedJobIds.has(lastActiveJobId) && lastCaptureMode !== "dom-image" && now - lastJobStartedAt <= 300_000) {
    return { jobId: lastActiveJobId, startedAt: lastJobStartedAt };
  }
  return null;
}

async function handleCompletedDownload(downloadId) {
  try {
    const activeJob = resolveMostRecentPendingDownloadJob();
    if (!activeJob) return;

    const items = await chrome.downloads.search({ id: downloadId });
    const item = items?.[0];
    if (!isImageDownloadItem(item)) return;

    if (item.startTime) {
      const dlMs = Date.parse(item.startTime);
      if (Number.isFinite(dlMs) && dlMs < activeJob.startedAt - 3000) return;
    }

    const dataUrl = await downloadItemToDataUrl(item);
    await submitJobResult({ jobId: activeJob.jobId, imageDataUrl: dataUrl });
  } catch (err) {
    console.warn("Sifr downloads watcher warning:", err);
  }
}

async function captureLatestImageDownload(explicitJobId) {
  const targetJobId = explicitJobId || lastActiveJobId;
  if (!targetJobId) {
    return { ok: false, error: "لا توجد مهمة نشطة لربط الصورة بها." };
  }
  try {
    const items = await chrome.downloads.search({ limit: 20, orderBy: ["-startTime"] });
    const candidate = items.find(
      (it) =>
        it.state === "complete" &&
        !exportedDownloadIds.has(it.id) &&
        isImageDownloadItem(it),
    );
    if (!candidate) {
      return { ok: false, error: "لم يتم العثور على صورة مكتملة حديثاً في مجلد التنزيلات." };
    }
    const dataUrl = await downloadItemToDataUrl(candidate);
    return await submitJobResult({ jobId: targetJobId, imageDataUrl: dataUrl });
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}

async function safeStartDownload(options) {
  return await new Promise((resolve) => {
    chrome.downloads.download(options, (downloadId) => {
      if (typeof downloadId === "number") {
        exportedDownloadIds.add(downloadId);
        resolve(downloadId);
      } else {
        resolve(null);
      }
    });
  });
}

async function downloadPanelKitToFolder(job, hydratedRefs) {
  const folder = "Sifr-Panels/ch-p" + String(job.panelOrder || 1).padStart(2, "0") + "-" + String(job.id || "").slice(-4);
  const promptBody =
    (job.prompt || job.compactPrompt || "") +
    (job.negativePrompt ? "\\n\\nNEGATIVE PROMPT:\\n" + job.negativePrompt : "");
  await safeStartDownload({
    url: "data:text/plain;charset=utf-8," + encodeURIComponent(promptBody),
    filename: folder + "/00-prompt.txt",
    conflictAction: "overwrite",
    saveAs: false,
  });
  const scriptBody =
    "Panel #" +
    (job.panelOrder || 1) +
    "\\nAspect Ratio: " +
    (job.aspectRatio || "2:3") +
    "\\nTarget URL: " +
    (job.targetUrl || "") +
    "\\n\\nScene Action & Dialogue:\\n" +
    (job.scriptSummary || "N/A");
  await safeStartDownload({
    url: "data:text/plain;charset=utf-8," + encodeURIComponent(scriptBody),
    filename: folder + "/00-script.txt",
    conflictAction: "overwrite",
    saveAs: false,
  });
  for (let i = 0; i < hydratedRefs.length; i++) {
    const ref = hydratedRefs[i];
    const ext = (ref.mime || "").includes("png") ? "png" : (ref.mime || "").includes("webp") ? "webp" : "jpg";
    const safeKind = String(ref.kind || "ref").replace(/[^a-z0-9_-]/gi, "_");
    await safeStartDownload({
      url: "data:" + (ref.mime || "image/png") + ";base64," + ref.base64,
      filename: folder + "/ref-" + (i + 1) + "-" + safeKind + "." + ext,
      conflictAction: "overwrite",
      saveAs: false,
    });
  }
}

async function findStudioTab(studioUrl) {
  let tabs = [];
  try {
    tabs = await chrome.tabs.query({ url: studioUrl + "/*" });
  } catch {}
  if (tabs[0]) return tabs[0];
  try {
    const allTabs = await chrome.tabs.query({});
    const targetHost = getHostnameSafe(studioUrl);
    if (targetHost) {
      const byHost = allTabs.find((t) => getHostnameSafe(t.url || "") === targetHost);
      if (byHost) return byHost;
    }
    const aiPreview = allTabs.find(
      (t) =>
        t.url &&
        /^https:\\/\\/ais-(dev|pre)-[^/]+\\.run\\.app/i.test(t.url)
    );
    if (aiPreview) return aiPreview;
    const aiStudioHost = allTabs.find(
      (t) => t.url && /^https:\\/\\/aistudio\\.google\\.com\\//i.test(t.url)
    );
    if (aiStudioHost) return aiStudioHost;
  } catch {}
  return null;
}

async function callStudioApi(studioUrl, endpoint, options = {}) {
  const fullUrl = studioUrl + endpoint;
  let directErrMsg = "";
  try {
    const res = await fetch(fullUrl, {
      method: options.method || "GET",
      headers: options.headers || {},
      body: options.body ? JSON.stringify(options.body) : undefined,
      credentials: "omit",
    });
    const text = await res.text();
    const ct = (res.headers.get("content-type") || "").toLowerCase();
    let data = null;
    if (ct.includes("application/json") || text.trim().startsWith("{") || text.trim().startsWith("[")) {
      try { data = JSON.parse(text); } catch { data = null; }
    }
    if (res.ok && data !== null) return data;
    if (res.status === 401 || res.status === 400 || res.status === 404) {
      throw new Error((data && data.error) || ("HTTP " + res.status));
    }
    directErrMsg =
      data === null
        ? "استجابة غير JSON من خادم الاستوديو (غالباً صفحة تسجيل دخول AI Studio)"
        : ("HTTP " + res.status);
  } catch (directErr) {
    directErrMsg = String(directErr?.message || directErr || directErrMsg || "تعذّر الاتصال المباشر");
  }

  const tab = await findStudioTab(studioUrl);
  if (!tab) {
    throw new Error(directErrMsg + " — افتح تبويب الاستوديو (أو رابط المعاينة المستقل) في المتصفح نفسه.");
  }
  const isAiStudioWrapper = Boolean(tab.url && /^https:\\/\\/aistudio\\.google\\.com\\//i.test(tab.url));
  const results = await chrome.scripting.executeScript({
    target: { tabId: tab.id, allFrames: isAiStudioWrapper },
    func: async (expectedOrigin, pathAndQuery, method, headers, bodyData, allowIframeMatch) => {
      try {
        const curOrigin = location.origin || "";
        const isPreviewFrame = /^https:\\/\\/ais-(dev|pre)-[^/]+\\.run\\.app/i.test(curOrigin);
        if (allowIframeMatch && curOrigin !== expectedOrigin && !isPreviewFrame) {
          return { skip: true };
        }
        const finalUrl =
          curOrigin === expectedOrigin || isPreviewFrame
            ? curOrigin + pathAndQuery
            : expectedOrigin + pathAndQuery;
        const res = await fetch(finalUrl, {
          method: method || "GET",
          headers: headers || {},
          body: bodyData !== null && bodyData !== undefined ? JSON.stringify(bodyData) : undefined,
          credentials: "include",
        });
        const text = await res.text();
        let data = null;
        try { data = JSON.parse(text); } catch { data = null; }
        if (res.ok && data !== null) {
          return { ok: true, status: res.status, data };
        }
        return {
          ok: false,
          status: res.status,
          error: (data && data.error) || ("HTTP " + res.status),
        };
      } catch (err) {
        return { ok: false, error: String(err) };
      }
    },
    args: [
      String(studioUrl),
      String(endpoint),
      String(options.method || "GET"),
      options.headers || {},
      options.body === undefined ? null : JSON.parse(JSON.stringify(options.body)),
      isAiStudioWrapper,
    ],
  });
  const hit = (results || []).find((r) => r && r.result && !r.result.skip);
  const resObj = hit ? hit.result : null;
  if (resObj && resObj.ok) return resObj.data;
  throw new Error(resObj?.error || directErrMsg || "Scripting API call failed — افتح رابط المعاينة المستقل في تبويب منفصل.");
}

async function getStudioStatus() {
  const cfg = await getCfg();
  const meta = await chrome.storage.local.get(["lastPollError", "lastPollAt"]);
  try {
    const data = await callStudioApi(cfg.studioUrl, "/api/bridge/status", {
      headers: { "X-Bridge-Token": cfg.token },
    });
    if (data?.selectors) {
      await chrome.storage.local.set({ cachedSelectors: data.selectors });
    }
    return { ok: true, data, lastPollError: meta.lastPollError || "", lastPollAt: meta.lastPollAt || "" };
  } catch (err) {
    return { ok: false, error: String(err?.message || err), lastPollError: meta.lastPollError || "" };
  }
}

async function resumeStudioQueue() {
  const cfg = await getCfg();
  try {
    const data = await callStudioApi(cfg.studioUrl, "/api/bridge/resume", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Bridge-Token": cfg.token },
      body: {},
    });
    return { ok: true, ...data };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}

async function resetBridgeQueue(stopListening = false) {
  const cfg = await getCfg();
  lastActiveJobId = null;
  lastProjectId = null;
  lastJobStartedAt = 0;
  jobsOnCurrentChat = 0;
  for (const k of Object.keys(activeJobsByTabId)) delete activeJobsByTabId[k];
  completedJobIds.clear();
  try {
    const storagePatch = {
      completedJobIdsCache: [],
      jobsOnCurrentChat: 0,
      lastProjectId: "",
      lastPollError: "",
    };
    if (stopListening) {
      storagePatch.enabled = false;
    }
    await chrome.storage.local.set(storagePatch);
  } catch {}
  try {
    const data = await callStudioApi(cfg.studioUrl, "/api/bridge/clear", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Bridge-Token": cfg.token },
      body: { resetAll: true },
    });
    return { ok: true, clearedCount: data?.clearedCount || 0, ...data };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}

async function syncRemoteSelectors() {
  const cfg = await getCfg();
  try {
    const data = await callStudioApi(cfg.studioUrl, "/api/bridge/selectors", {
      headers: { "X-Bridge-Token": cfg.token },
    });
    if (data?.selectors) {
      await chrome.storage.local.set({ cachedSelectors: data.selectors });
      return { ok: true, selectors: data.selectors };
    }
  } catch {}
  return { ok: false, selectors: cfg.cachedSelectors };
}

async function pushCalibratedSelectors(patch) {
  const cfg = await getCfg();
  const merged = {
    source: "calibrated",
    siteHost: patch.siteHost || undefined,
    targetUrl: patch.targetUrl || undefined,
    captureMode: patch.captureMode || undefined,
    autoDownloadPanelKit:
      typeof patch.autoDownloadPanelKit === "boolean" ? patch.autoDownloadPanelKit : undefined,
    editorSelectors: patch.editorSelectors || undefined,
    sendSelectors: patch.sendSelectors || undefined,
    uploadButtonSelectors: patch.uploadButtonSelectors || undefined,
    downloadMenuSelectors: patch.downloadMenuSelectors || undefined,
    downloadButtonSelectors: patch.downloadButtonSelectors || undefined,
  };
  await chrome.storage.local.set({ cachedSelectors: { ...(cfg.cachedSelectors || {}), ...merged } });
  try {
    const data = await callStudioApi(cfg.studioUrl, "/api/bridge/selectors", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Bridge-Token": cfg.token },
      body: merged,
    });
    if (data?.selectors) {
      await chrome.storage.local.set({ cachedSelectors: data.selectors });
      return { ok: true, selectors: data.selectors };
    }
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
  return { ok: true };
}

function getHostnameSafe(urlStr) {
  try {
    return new URL(urlStr).hostname.toLowerCase();
  } catch {
    return "";
  }
}

async function sendToActiveOrTargetTab(message, preferCurrentActive = true) {
  let targetTab = null;
  if (preferCurrentActive) {
    const activeTabs = await chrome.tabs.query({ active: true, currentWindow: true });
    if (activeTabs[0]?.url && /^https?:\\/\\//i.test(activeTabs[0].url)) {
      targetTab = activeTabs[0];
    }
  }
  if (!targetTab) {
    const cfg = await getCfg();
    const host = getHostnameSafe(cfg.targetUrl);
    const tabs = host
      ? await chrome.tabs.query({ url: "*://" + host + "/*" })
      : await chrome.tabs.query({ url: "https://gemini.google.com/*" });
    targetTab = tabs[0] || null;
  }
  if (!targetTab) {
    return { ok: false, error: "لا يوجد تبويب موقع توليد مفتوح حالياً." };
  }
  await chrome.tabs.update(targetTab.id, { active: true });
  try {
    return await chrome.tabs.sendMessage(targetTab.id, message);
  } catch {
    await chrome.scripting.executeScript({ target: { tabId: targetTab.id }, files: ["content-gemini.js"] });
    await new Promise((r) => setTimeout(r, 700));
    return await chrome.tabs.sendMessage(targetTab.id, message);
  }
}

async function waitTabComplete(tabId, timeoutMs = 4500) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const t = await chrome.tabs.get(tabId);
      if (t?.status === "complete") return t;
    } catch {
      break;
    }
    await new Promise((r) => setTimeout(r, 220));
  }
  return null;
}

async function resolveOrOpenTargetTab(targetUrl, options = {}) {
  const cfg = options.cfg || await getCfg();
  const forceFocus = Boolean(options.forceFocus);
  const shouldActivate = forceFocus ? true : !cfg.backgroundMode;
  const effectiveUrl = /^https?:\\/\\//i.test(targetUrl || "") ? targetUrl : "https://gemini.google.com/image";
  const host = getHostnameSafe(effectiveUrl);
  const queryPattern = host ? "*://" + host + "/*" : "https://gemini.google.com/*";
  const tabs = await chrome.tabs.query({ url: queryPattern });
  let targetTab =
    tabs.find((t) => t.url && t.url.startsWith(effectiveUrl.split("?")[0])) ||
    tabs.find((t) => t.url && (t.url.includes("/image") || t.url.includes("/app"))) ||
    tabs[0];

  if (!targetTab) {
    targetTab = await chrome.tabs.create({ url: effectiveUrl, active: shouldActivate });
    await waitTabComplete(targetTab.id, 4500);
  } else if (shouldActivate) {
    await chrome.tabs.update(targetTab.id, { active: true });
  }
  return targetTab;
}

async function fetchRefAsBase64(studioUrl, url) {
  const full = url.startsWith("http") || url.startsWith("data:") ? url : studioUrl + url;
  if (full.startsWith("data:")) {
    const comma = full.indexOf(",");
    const mime = full.slice(5, comma).split(";")[0] || "image/png";
    return { mime, base64: full.slice(comma + 1) };
  }
  if (/^https?:\\/\\//i.test(full) && url.startsWith("http")) {
    try {
      const directResp = await fetch(full, { credentials: "omit" });
      if (directResp.ok) {
        const blob = await directResp.blob();
        const buf = await blob.arrayBuffer();
        const bytes = new Uint8Array(buf);
        let bin = "";
        for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
        return { mime: blob.type || "image/webp", base64: btoa(bin) };
      }
    } catch {
      // Fall back to fetching through Studio tab below
    }
  }
  let tab = await findStudioTab(studioUrl);
  if (!tab) tab = await chrome.tabs.create({ url: studioUrl, active: false });
  let fetchTarget = full;
  try {
    if (!url.startsWith("http") && !url.startsWith("data:") && tab.url && /^https?:\\/\\//i.test(tab.url)) {
      fetchTarget = new URL(tab.url).origin + url;
    }
  } catch {}
  const results = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: async (fetchUrl) => {
      const sameOrigin = new URL(fetchUrl, location.href).origin === location.origin;
      const r = await fetch(fetchUrl, { credentials: sameOrigin ? "include" : "omit" });
      if (!r.ok) throw new Error("HTTP " + r.status + " fetching ref");
      const blob = await r.blob();
      const buf = await blob.arrayBuffer();
      const bytes = new Uint8Array(buf);
      let bin = "";
      for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
      return { type: blob.type || "image/png", b64: btoa(bin) };
    },
    args: [String(fetchTarget)]
  });
  const fetched = results?.[0]?.result;
  if (!fetched) throw new Error("Failed fetching ref image");
  return { mime: fetched.type, base64: fetched.b64 };
}

async function reportJobFail(msg) {
  const cfg = await getCfg();
  try {
    await callStudioApi(cfg.studioUrl, "/api/bridge/jobs/" + encodeURIComponent(msg.jobId || "none") + "/fail", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Bridge-Token": cfg.token },
      body: {
        error: msg.error || "فشل غير معروف في صفحة التوليد",
        softRetry: Boolean(msg.softRetry),
      }
    });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}

async function pollNextJob() {
  if (busyPolling) return;
  await loadPersistedBridgeCache();
  const cfg = await getCfg();
  if (!cfg.enabled || !cfg.studioUrl || !cfg.token) return;
  busyPolling = true;
  lastPollAttemptAt = Date.now();
  let claimedJobId = null;
  try {
    const data = await callStudioApi(cfg.studioUrl, "/api/bridge/jobs/next?worker=" + encodeURIComponent(cfg.workerLabel), {
      headers: { "X-Bridge-Token": cfg.token }
    });
    await chrome.storage.local.set({ lastPollAt: new Date().toISOString(), lastPollOk: true, lastPollError: "" });
    if (data.paused || !data.job) return;
    claimedJobId = data.job.id;
    if (completedJobIds.has(claimedJobId)) return;
    lastActiveJobId = claimedJobId;
    lastJobStartedAt = Date.now();
    lastCaptureMode = data.job.captureMode || cfg.captureMode || "auto";

    const selRes = await syncRemoteSelectors();
    const activeSelectors = selRes?.selectors || cfg.cachedSelectors || null;
    const effectiveTargetUrl =
      data.job.targetUrl || activeSelectors?.targetUrl || cfg.targetUrl || "https://gemini.google.com/image";

    const targetTab = await resolveOrOpenTargetTab(effectiveTargetUrl, { cfg, forceFocus: false });
    activeJobsByTabId[targetTab.id] = {
      jobId: claimedJobId,
      projectId: data.job.projectId || "",
      startedAt: Date.now(),
      captureMode: lastCaptureMode,
    };

    const hydratedRefs = [];
    for (const ref of (data.job.references || []).slice(0, 6)) {
      try {
        const b64 = await fetchRefAsBase64(cfg.studioUrl, ref.url);
        hydratedRefs.push({ name: ref.name, kind: ref.kind, ...b64 });
      } catch (refErr) {
        console.warn("Ref fetch skipped:", ref.name, refErr);
      }
    }

    const shouldDownloadKit =
      typeof data.job.autoDownloadPanelKit === "boolean"
        ? data.job.autoDownloadPanelKit
        : Boolean(activeSelectors?.autoDownloadPanelKit || cfg.autoDownloadPanelKit);
    if (shouldDownloadKit) {
      await downloadPanelKitToFolder(data.job, hydratedRefs).catch((e) =>
        console.warn("Panel kit download warning:", e),
      );
    }

    const incomingProjectId = data.job.projectId || "";
    const switchedProject = Boolean(
      cfg.resetChatOnProjectSwitch &&
      lastProjectId &&
      incomingProjectId &&
      lastProjectId !== incomingProjectId
    );
    const needsChatReset = switchedProject || jobsOnCurrentChat >= 4;
    if (needsChatReset) {
      jobsOnCurrentChat = 0;
    }
    if (incomingProjectId) {
      lastProjectId = incomingProjectId;
    }
    await chrome.storage.local.set({
      jobsOnCurrentChat,
      lastProjectId: lastProjectId || "",
    }).catch(() => {});

    let resp;
    const payload = {
      type: "SIFR_EXECUTE_GEMINI_JOB",
      job: {
        ...data.job,
        targetUrl: effectiveTargetUrl,
        captureMode: lastCaptureMode,
        resetChatFirst: needsChatReset,
        switchedProject,
        backgroundMode: cfg.backgroundMode !== false,
      },
      hydratedRefs,
      selectors: activeSelectors,
    };
    try {
      resp = await chrome.tabs.sendMessage(targetTab.id, payload);
    } catch {
      await chrome.scripting.executeScript({ target: { tabId: targetTab.id }, files: ["content-gemini.js"] });
      await new Promise((r) => setTimeout(r, 350));
      resp = await chrome.tabs.sendMessage(targetTab.id, payload);
    }
    if (resp && resp.ok === false && !completedJobIds.has(claimedJobId)) {
      await reportJobFail({
        jobId: claimedJobId,
        error: resp.error || "تعذّر إكمال المهمة تلقائياً في تبويب الموقع",
        softRetry: true,
      });
    }
  } catch (err) {
    await chrome.storage.local.set({
      lastPollAt: new Date().toISOString(),
      lastPollOk: false,
      lastPollError: String(err?.message || err),
    }).catch(() => {});
    if (claimedJobId && !completedJobIds.has(claimedJobId)) {
      await reportJobFail({ jobId: claimedJobId, error: String(err?.message || err), softRetry: true });
    }
  } finally {
    busyPolling = false;
  }
}

async function submitJobResult(msg) {
  await loadPersistedBridgeCache();
  const cfg = await getCfg();
  const targetJobId = msg.jobId || lastActiveJobId;
  if (!targetJobId) return { ok: false, error: "لا توجد مهمة نشطة حالياً لإرفاق الصورة بها." };
  if (completedJobIds.has(targetJobId)) return { ok: true, alreadyCompleted: true };
  try {
    await callStudioApi(cfg.studioUrl, "/api/bridge/jobs/" + encodeURIComponent(targetJobId) + "/complete", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Bridge-Token": cfg.token },
      body: { imageDataUrl: msg.imageDataUrl, imageUrl: msg.imageUrl }
    });
    jobsOnCurrentChat += 1;
    for (const [tabKey, entry] of Object.entries(activeJobsByTabId)) {
      if (entry?.jobId === targetJobId) delete activeJobsByTabId[tabKey];
    }
    await persistCompletedJobId(targetJobId);
    setTimeout(() => { void pollNextJob(); }, 180);
    return { ok: true };
  } catch (err) {
    await reportJobFail({
      jobId: targetJobId,
      error: "فشل رفع الصورة المولّدة للاستوديو: " + String(err?.message || err),
      softRetry: true,
    });
    return { ok: false, error: String(err?.message || err) };
  }
}

async function reportQuotaHit(msg) {
  const cfg = await getCfg();
  try {
    await callStudioApi(cfg.studioUrl, "/api/bridge/jobs/" + encodeURIComponent(msg.jobId || "none") + "/quota-hit", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Bridge-Token": cfg.token },
      body: {
        reason: msg.reason || "انتهت حصة توليد الصور على الحساب الحالي",
        host: msg.host || undefined,
      }
    });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}`;

  const contentGeminiJs = `if (!window.__SIFR_BRIDGE_LOADED__) {
window.__SIFR_BRIDGE_LOADED__ = true;

const DEFAULT_SELECTORS = {
  editorSelectors: [
    'div[contenteditable="true"][aria-label*="Describe your image" i]',
    'div[contenteditable="true"][data-placeholder*="Describe your image" i]',
    'div[contenteditable="true"][aria-label*="صف صورتك"]',
    'textarea[placeholder*="Describe your image" i]',
    'rich-textarea div[contenteditable="true"]',
    'div[contenteditable="true"][role="textbox"]',
    'div[contenteditable="true"]',
    'textarea'
  ],
  sendSelectors: [
    'button[aria-label*="Send" i]:not([disabled])',
    'button[aria-label*="إرسال"]:not([disabled])',
    'button[aria-label*="Submit" i]:not([disabled])',
    'button[aria-label*="Generate" i]:not([disabled])',
    'button[aria-label*="Create" i]:not([disabled])',
    'button[aria-label*="إنشاء"]:not([disabled])',
    'button.send-button:not([disabled])',
    'button[mattooltip*="Send" i]:not([disabled])'
  ],
  uploadButtonSelectors: [
    'button[aria-label*="Upload" i]',
    'button[aria-label*="Add image" i]',
    'button[aria-label*="Add file" i]',
    'button[aria-label*="إضافة"]',
    'button[aria-label*="تحميل"]',
    'button[aria-label*="رفع"]'
  ],
  downloadMenuSelectors: [
    'button[aria-label*="More options" i]',
    'button[aria-label*="More actions" i]',
    'button[aria-label*="Show more" i]',
    'button[aria-label*="المزيد"]',
    'button[aria-label*="خيارات"]',
    'button[aria-haspopup="menu"]'
  ],
  downloadButtonSelectors: [
    'button[aria-label*="Download" i]',
    'a[download]',
    'button[mattooltip*="Download" i]',
    'button[aria-label*="تنزيل"]',
    'button[aria-label*="حفظ"]'
  ],
  fileInputSelectors: [
    'input[type="file"][accept*="image"]',
    'input[type="file"]'
  ],
  quotaPatterns: [
    "reached your image generation limit",
    "limit for generating images",
    "try again later",
    "quota exceeded",
    "upgrade to.*advanced",
    "وصلت إلى الحد",
    "تجاوزت الحد",
    "انتهت الحصة"
  ]
};

let lastPromptText = "";
let lastJobId = null;

function mergeSelectors(remote) {
  if (!remote || typeof remote !== "object") return DEFAULT_SELECTORS;
  const host = (location.hostname || "").toLowerCase();
  const hostProfile = remote.siteMacros && host ? remote.siteMacros[host] : null;
  const pick = (key) => {
    const h = hostProfile && Array.isArray(hostProfile[key]) ? hostProfile[key].filter(Boolean) : [];
    const r = Array.isArray(remote[key]) ? remote[key].filter(Boolean) : [];
    const d = DEFAULT_SELECTORS[key] || [];
    return Array.from(new Set([...h, ...r, ...d]));
  };
  return {
    editorSelectors: pick("editorSelectors"),
    sendSelectors: pick("sendSelectors"),
    uploadButtonSelectors: pick("uploadButtonSelectors"),
    downloadMenuSelectors: pick("downloadMenuSelectors"),
    downloadButtonSelectors: pick("downloadButtonSelectors"),
    fileInputSelectors: pick("fileInputSelectors"),
    quotaPatterns: pick("quotaPatterns"),
  };
}

function queryAllDeep(selector, root = document, acc = []) {
  try {
    root.querySelectorAll(selector).forEach((el) => acc.push(el));
  } catch {}
  let nodes = [];
  try { nodes = root.querySelectorAll("*"); } catch {}
  for (const el of nodes) {
    if (el.shadowRoot) {
      queryAllDeep(selector, el.shadowRoot, acc);
    }
  }
  return acc;
}

function isVisible(el) {
  if (!el) return false;
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0 && getComputedStyle(el).visibility !== "hidden";
}

function findFirstDeep(selectors, requireVisible = true) {
  for (const sel of selectors) {
    const hits = queryAllDeep(sel);
    for (const el of hits) {
      if (!requireVisible || isVisible(el)) return el;
    }
  }
  return null;
}

function findLastVisibleDeep(selectors) {
  for (const sel of selectors) {
    const hits = queryAllDeep(sel).filter((el) => isVisible(el));
    if (hits.length > 0) return hits[hits.length - 1];
  }
  return null;
}

function checkQuotaBanner(sel) {
  const text = document.body?.innerText || "";
  for (const pat of sel.quotaPatterns) {
    try {
      if (new RegExp(pat, "i").test(text)) return text.slice(0, 200);
    } catch {}
  }
  return null;
}

function base64ToFile(base64, mime, filename) {
  const bin = atob(base64);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return new File([arr], filename, { type: mime });
}

function collectVisibleGeneratedImages(excludeInputArea = true) {
  return queryAllDeep("img")
    .filter((img) => {
      const src = img.currentSrc || img.src || "";
      if (!src) return false;
      if (excludeInputArea && img.closest("form, rich-textarea, input-area-v2, user-query, .input-area, .attachment-preview, .uploader-file-preview, #sifr-bridge-hud")) {
        return false;
      }
      const w = img.naturalWidth || img.width || 0;
      const h = img.naturalHeight || img.height || 0;
      if (w < 256 || h < 256) return false;
      return src.startsWith("https://") || src.startsWith("http://") || src.startsWith("blob:") || src.startsWith("data:image/");
    })
    .map((img) => ({ el: img, src: img.currentSrc || img.src, y: img.getBoundingClientRect().top }));
}

async function imageSrcToDataUrl(src) {
  if (src.startsWith("data:image/")) return src;
  try {
    const resp = await fetch(src, { credentials: "include" });
    if (resp.ok) {
      const blob = await resp.blob();
      if (blob && blob.size >= 512) {
        return await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onloadend = () => resolve(String(reader.result));
          reader.onerror = reject;
          reader.readAsDataURL(blob);
        });
      }
    }
  } catch {
    // Page-context fetch can fail on cross-origin Google CDN URLs (CORS) — fall through to background SW fetch
  }
  if (/^https?:\\/\\//i.test(src)) {
    const bgRes = await chrome.runtime.sendMessage({ type: "SIFR_BG_FETCH_IMAGE", url: src }).catch(() => null);
    if (bgRes?.ok && bgRes?.dataUrl) {
      return bgRes.dataUrl;
    }
    throw new Error(bgRes?.error || "Background image fetch failed");
  }
  throw new Error("Could not extract DOM image src");
}

function buildResilientSelector(el) {
  if (!el || el === document.body) return "body";
  const tag = el.tagName.toLowerCase();
  const aria = el.getAttribute("aria-label");
  if (aria && aria.length <= 60) {
    return tag + '[aria-label="' + aria.replace(/"/g, '\\"') + '"]';
  }
  const placeholder = el.getAttribute("data-placeholder") || el.getAttribute("placeholder");
  if (placeholder && placeholder.length <= 60) {
    const attr = el.getAttribute("data-placeholder") ? "data-placeholder" : "placeholder";
    return tag + '[' + attr + '="' + placeholder.replace(/"/g, '\\"') + '"]';
  }
  if (el.id && /^[a-zA-Z][\\w-]*$/.test(el.id)) {
    return "#" + el.id;
  }
  const role = el.getAttribute("role");
  if (el.isContentEditable && role) {
    return tag + '[contenteditable="true"][role="' + role + '"]';
  }
  if (el.isContentEditable) {
    return tag + '[contenteditable="true"]';
  }
  const parts = [];
  let cur = el;
  while (cur && cur.nodeType === 1 && parts.length < 4 && cur !== document.body) {
    let seg = cur.tagName.toLowerCase();
    const cls = Array.from(cur.classList || []).filter((c) => c && !/\\d{4,}/.test(c)).slice(0, 2);
    if (cls.length) seg += "." + cls.join(".");
    parts.unshift(seg);
    cur = cur.parentElement;
  }
  return parts.join(" > ");
}

function insertTextIntoEditor(editor, text) {
  editor.focus();
  if (editor.tagName === "TEXTAREA" || editor.tagName === "INPUT") {
    const proto = editor.tagName === "TEXTAREA" ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    if (setter) setter.call(editor, text);
    else editor.value = text;
    editor.dispatchEvent(new Event("input", { bubbles: true }));
    editor.dispatchEvent(new Event("change", { bubbles: true }));
    return;
  }
  try {
    const sel = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(editor);
    sel.removeAllRanges();
    sel.addRange(range);
    const ok = document.execCommand("insertText", false, text);
    if (ok && (editor.textContent || "").trim().length > 0) {
      editor.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: text }));
      return;
    }
  } catch {}
  editor.textContent = text;
  editor.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: text }));
}

function closeOpenPopupMenu() {
  try {
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", keyCode: 27, which: 27, bubbles: true }));
    document.dispatchEvent(new KeyboardEvent("keyup", { key: "Escape", code: "Escape", keyCode: 27, which: 27, bubbles: true }));
  } catch {}
}

async function waitForCondition(fn, timeoutMs = 2000, intervalMs = 120) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const val = await fn();
      if (val) return val;
    } catch {}
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  return null;
}

async function waitForDomMutation(timeoutMs = 1400, checkFn = null) {
  if (checkFn) {
    try {
      const immediate = checkFn();
      if (immediate) return immediate;
    } catch {}
  }
  return await new Promise((resolve) => {
    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      try { obs.disconnect(); } catch {}
      clearTimeout(timer);
      resolve(val);
    };
    const obs = new MutationObserver(() => {
      if (!checkFn) {
        finish(true);
        return;
      }
      try {
        const hit = checkFn();
        if (hit) finish(hit);
      } catch {}
    });
    try {
      obs.observe(document.body || document.documentElement, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["src", "srcset", "disabled", "aria-disabled"],
      });
    } catch {}
    const timer = setTimeout(() => finish(checkFn ? checkFn() : false), timeoutMs);
  });
}

async function attachFilesToEditor(editor, files, sel) {
  if (!files || files.length === 0) return;
  const dt = new DataTransfer();
  files.forEach((f) => dt.items.add(f));
  const prevThumbCount = collectVisibleGeneratedImages(false).length;
  const hasPreviewMounted = () =>
    collectVisibleGeneratedImages(false).length > prevThumbCount ||
    Boolean(findFirstDeep(['.attachment-preview', '.uploader-file-preview', 'button[aria-label*="Remove" i]', 'button[aria-label*="حذف"]'], true));

  // 1) Try injecting directly into an existing hidden <input type="file"> (zero dialogs, zero menu clicks)
  const imgInput = findFirstDeep(sel.fileInputSelectors, false);
  if (imgInput) {
    try {
      imgInput.files = dt.files;
      imgInput.dispatchEvent(new Event("change", { bubbles: true }));
      updateLiveBanner("1/5: تم إرفاق " + files.length + " صور مرجعية مباشرة في حقل الرفع", "#22c55e");
      await waitForCondition(hasPreviewMounted, 1500, 120);
      return;
    } catch {}
  }

  // 2) Click '+' only to reveal a lazily-mounted <input type="file"> (never clicking OS-dialog "Upload files")
  const uploadBtn = findFirstDeep(sel.uploadButtonSelectors, true);
  if (uploadBtn) {
    try {
      await highlightAndClick(uploadBtn, "نقرة 1/5: فتح قائمة (+)", "#38bdf8", true);
      const laterInput = await waitForCondition(() => findFirstDeep(sel.fileInputSelectors, false), 900, 100);
      if (laterInput) {
        laterInput.files = dt.files;
        laterInput.dispatchEvent(new Event("change", { bubbles: true }));
        closeOpenPopupMenu();
        updateLiveBanner("1/5: تم إرفاق " + files.length + " صور مرجعية تلقائياً", "#22c55e");
        await waitForCondition(hasPreviewMounted, 1500, 120);
        return;
      }
      // Close the '+' menu (like Gemini's Upload files / Add from Drive menu) so it does not cover the editor
      closeOpenPopupMenu();
      await new Promise((r) => setTimeout(r, 150));
    } catch {}
  }

  // 3) Fallback: paste images directly into the editor (works on Gemini, ChatGPT, Grok, Whisk without any file dialog)
  updateLiveBanner("1/5: جارٍ لصق " + files.length + " صور مرجعية داخل مربع الكتابة...", "#38bdf8");
  editor.focus();
  try {
    editor.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: dt }));
  } catch {}
  const pastedOk = await waitForCondition(hasPreviewMounted, 1300, 120);

  // 4) Extra fallback: synthetic drag-and-drop onto editor if paste didn't mount any preview
  if (!pastedOk) {
    try {
      editor.dispatchEvent(new DragEvent("dragenter", { bubbles: true, cancelable: true, dataTransfer: dt }));
      editor.dispatchEvent(new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: dt }));
      editor.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: dt }));
      await waitForCondition(hasPreviewMounted, 1300, 120);
    } catch {}
  }
}

function showAssistantHud(message, jobId, promptText) {
  const existing = document.getElementById("sifr-bridge-hud");
  if (existing) existing.remove();

  const hud = document.createElement("div");
  hud.id = "sifr-bridge-hud";
  hud.dir = "rtl";
  hud.style.cssText =
    "position:fixed;bottom:18px;left:18px;z-index:2147483647;background:#0f172a;color:#f8fafc;border:1px solid #f59e0b;border-radius:12px;padding:10px 12px;font-family:system-ui,sans-serif;font-size:12px;box-shadow:0 12px 32px rgba(0,0,0,.45);max-width:360px;display:flex;flex-direction:column;gap:8px;";

  const title = document.createElement("div");
  title.style.cssText = "font-weight:700;color:#fbbf24;display:flex;justify-content:space-between;align-items:center;";
  title.textContent = "جسر سِفر الشامل — المساعد السريع";
  const closeBtn = document.createElement("button");
  closeBtn.textContent = "×";
  closeBtn.style.cssText = "background:transparent;color:#94a3b8;border:0;font-size:16px;cursor:pointer;";
  closeBtn.onclick = () => hud.remove();
  title.appendChild(closeBtn);

  const info = document.createElement("div");
  info.style.cssText = "font-size:11px;line-height:1.5;color:#e2e8f0;";
  info.textContent = message;

  const row = document.createElement("div");
  row.style.cssText = "display:flex;flex-wrap:wrap;gap:6px;";

  const mkBtn = (label, bg, onClick) => {
    const b = document.createElement("button");
    b.textContent = label;
    b.style.cssText = "background:" + bg + ";color:#fff;border:0;border-radius:6px;padding:6px 9px;font-size:11px;font-weight:600;cursor:pointer;";
    b.onclick = onClick;
    return b;
  };

  if (promptText) {
    row.appendChild(mkBtn("نسخ البرومبت", "#334155", async () => {
      await navigator.clipboard.writeText(promptText).catch(() => {});
      info.textContent = "تم نسخ البرومبت — الصقه واضغط إرسال.";
    }));
  }

  row.appendChild(mkBtn("معايرة (5 نقرات)", "#0284c7", () => {
    hud.remove();
    startCalibrationMode();
  }));

  row.appendChild(mkBtn("التقاط من الصفحة", "#059669", async () => {
    info.textContent = "جارٍ التقاط أحدث صورة وإرسالها للاستوديو...";
    try {
      await captureAndSendLatestImage(jobId);
      info.textContent = "تم إرسال الصورة للاستوديو بنجاح!";
      setTimeout(() => hud.remove(), 2000);
    } catch (e) {
      info.textContent = String(e?.message || e);
    }
  }));

  row.appendChild(mkBtn("التقاط آخر تنزيل", "#d97706", async () => {
    info.textContent = "جارٍ سحب آخر صورة منزّلة وإرسالها للاستوديو...";
    const res = await chrome.runtime.sendMessage({ type: "SIFR_CAPTURE_LATEST_DOWNLOAD", jobId: jobId || lastJobId });
    if (res?.ok) {
      info.textContent = "تم رفع الصورة المنزّلة للاستوديو بنجاح!";
      setTimeout(() => hud.remove(), 2000);
    } else {
      info.textContent = res?.error || "تعذّر سحب الصورة من التنزيلات.";
    }
  }));

  const fileInput = document.createElement("input");
  fileInput.type = "file";
  fileInput.accept = "image/*";
  fileInput.style.display = "none";
  fileInput.onchange = async () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    info.textContent = "جارٍ رفع الصورة المختارة للاستوديو...";
    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(String(reader.result));
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
    const res = await chrome.runtime.sendMessage({
      type: "SIFR_JOB_RESULT",
      jobId: jobId || lastJobId,
      imageDataUrl: dataUrl,
    });
    if (res?.ok) {
      info.textContent = "تم رفع الصورة يدوياً للاستوديو!";
      setTimeout(() => hud.remove(), 2000);
    } else {
      info.textContent = res?.error || "تعذّر رفع الملف.";
    }
  };
  hud.appendChild(fileInput);
  row.appendChild(mkBtn("اختيار ملف صورة", "#475569", () => fileInput.click()));
  row.appendChild(mkBtn("تصفير الطابور", "#991b1b", async () => {
    info.textContent = "جارٍ تصفير الطابور...";
    const res = await chrome.runtime.sendMessage({ type: "SIFR_RESET_QUEUE", stopListening: false });
    info.textContent = res?.ok ? "تم تصفير الطابور بالكامل." : (res?.error || "تعذّر تصفير الطابور.");
    if (res?.ok) setTimeout(() => hud.remove(), 1500);
  }));

  hud.appendChild(title);
  hud.appendChild(info);
  hud.appendChild(row);
  document.body.appendChild(hud);
}

async function captureAndSendLatestImage(jobId) {
  const imgs = collectVisibleGeneratedImages(true).sort((a, b) => b.y - a.y);
  if (imgs.length === 0) {
    throw new Error("لم يتم العثور على صورة مولّدة واضحة في الصفحة.");
  }
  const dataUrl = await imageSrcToDataUrl(imgs[0].src);
  const res = await chrome.runtime.sendMessage({
    type: "SIFR_JOB_RESULT",
    jobId: jobId || lastJobId,
    imageDataUrl: dataUrl,
  });
  if (res && res.ok === false) {
    throw new Error(res.error || "تعذّر رفع الصورة للاستوديو.");
  }
}

function startCalibrationMode() {
  const existing = document.getElementById("sifr-cal-banner");
  if (existing) existing.remove();

  const steps = [
    { key: "uploadButtonSelectors", label: "الخطوة 1/5: انقر على زر رفع المراجع (+) (أو تخطّي)" },
    { key: "editorSelectors", label: "الخطوة 2/5: انقر على مربع كتابة البرومبت" },
    { key: "sendSelectors", label: "الخطوة 3/5: انقر على زر الإرسال / التوليد (أو تخطّي)" },
    { key: "downloadMenuSelectors", label: "الخطوة 4/5: انقر على زر القائمة (...) لفتح خيار التنزيل (أو تخطّي)" },
    { key: "downloadButtonSelectors", label: "الخطوة 5/5: انقر على زر التنزيل Download (أو تخطّي)" },
  ];
  let idx = 0;
  let ignoreSyntheticClick = false;
  const captured = {};

  const banner = document.createElement("div");
  banner.id = "sifr-cal-banner";
  banner.dir = "rtl";
  banner.style.cssText =
    "position:fixed;top:16px;left:50%;transform:translateX(-50%);z-index:2147483647;background:#0f172a;color:#f8fafc;border:2px solid #0284c7;border-radius:12px;padding:10px 14px;font-family:system-ui,sans-serif;font-size:12.5px;display:flex;align-items:center;gap:10px;box-shadow:0 12px 32px rgba(0,0,0,.5);";

  const txt = document.createElement("span");
  txt.textContent = steps[0].label;

  const skipBtn = document.createElement("button");
  skipBtn.textContent = "تخطّي";
  skipBtn.style.cssText = "background:#334155;color:#fff;border:0;border-radius:6px;padding:5px 9px;font-size:11px;cursor:pointer;";

  const cancelBtn = document.createElement("button");
  cancelBtn.textContent = "إلغاء";
  cancelBtn.style.cssText = "background:#991b1b;color:#fff;border:0;border-radius:6px;padding:5px 9px;font-size:11px;cursor:pointer;";

  const finish = async () => {
    document.removeEventListener("click", onClick, true);
    banner.remove();
    if (Object.keys(captured).length > 0) {
      await chrome.runtime.sendMessage({
        type: "SIFR_SAVE_SELECTORS",
        selectors: {
          ...captured,
          siteHost: (location.hostname || "").toLowerCase(),
          targetUrl: location.href,
        },
      });
      showAssistantHud("تم حفظ ماكرو (" + location.hostname + ") ذو الـ 5 نقرات في الاستوديو بنجاح!", lastJobId, lastPromptText);
    }
  };

  const advance = () => {
    idx += 1;
    if (idx >= steps.length) void finish();
    else txt.textContent = steps[idx].label;
  };

  const onClick = (ev) => {
    if (ignoreSyntheticClick) return;
    if (banner.contains(ev.target)) return;
    ev.preventDefault();
    ev.stopPropagation();
    const step = steps[idx];
    const targetEl = ev.target;
    const selStr = buildResilientSelector(targetEl);
    captured[step.key] = [selStr];
    targetEl.style.outline = "3px solid #22c55e";
    setTimeout(() => { targetEl.style.outline = ""; }, 700);
    advance();
    if (step.key === "downloadMenuSelectors") {
      setTimeout(() => {
        ignoreSyntheticClick = true;
        try { targetEl.click(); } catch {}
        setTimeout(() => { ignoreSyntheticClick = false; }, 120);
      }, 150);
    }
  };

  skipBtn.onclick = () => advance();
  cancelBtn.onclick = () => {
    document.removeEventListener("click", onClick, true);
    banner.remove();
  };

  banner.appendChild(txt);
  banner.appendChild(skipBtn);
  banner.appendChild(cancelBtn);
  document.body.appendChild(banner);
  document.addEventListener("click", onClick, true);
}

function updateLiveBanner(text, color = "#0284c7", autoHideMs = 0) {
  let banner = document.getElementById("sifr-live-banner");
  if (!banner) {
    banner = document.createElement("div");
    banner.id = "sifr-live-banner";
    banner.dir = "rtl";
    banner.style.cssText =
      "position:fixed;top:14px;left:50%;transform:translateX(-50%);z-index:2147483646;background:#0f172a;color:#f8fafc;border-radius:999px;padding:8px 16px;font-family:system-ui,sans-serif;font-size:12.5px;font-weight:600;display:flex;align-items:center;gap:8px;box-shadow:0 10px 28px rgba(0,0,0,.45);pointer-events:none;transition:border-color .2s ease;";
    const dot = document.createElement("span");
    dot.id = "sifr-live-dot";
    dot.style.cssText = "width:9px;height:9px;border-radius:50%;display:inline-block;flex-shrink:0;";
    const lbl = document.createElement("span");
    lbl.id = "sifr-live-text";
    banner.appendChild(dot);
    banner.appendChild(lbl);
    document.body.appendChild(banner);
  }
  banner.style.border = "2px solid " + color;
  const dot = banner.querySelector("#sifr-live-dot");
  if (dot) dot.style.background = color;
  const lbl = banner.querySelector("#sifr-live-text");
  if (lbl) lbl.textContent = text;
  if (autoHideMs > 0) {
    setTimeout(() => {
      const cur = document.getElementById("sifr-live-banner");
      if (cur && lbl && lbl.textContent === text) cur.remove();
    }, autoHideMs);
  }
}

let currentJobSilentMode = false;

async function highlightAndClick(el, label, color = "#22c55e", clickIt = true) {
  if (!el) return;
  updateLiveBanner(label, color);
  if (currentJobSilentMode) {
    if (clickIt) {
      try { el.click(); } catch {}
    }
    return;
  }
  try {
    el.scrollIntoView({ behavior: "smooth", block: "center", inline: "center" });
  } catch {}
  const prevOutline = el.style.outline;
  const prevOutlineOffset = el.style.outlineOffset;
  const prevBoxShadow = el.style.boxShadow;
  el.style.outline = "3px solid " + color;
  el.style.outlineOffset = "3px";
  el.style.boxShadow = "0 0 0 6px rgba(34,197,94,0.28)";

  let tag = null;
  try {
    const r = el.getBoundingClientRect();
    tag = document.createElement("div");
    tag.dir = "rtl";
    tag.textContent = label;
    tag.style.cssText =
      "position:fixed;z-index:2147483647;background:" + color + ";color:#0f172a;font-family:system-ui,sans-serif;font-size:11.5px;font-weight:700;padding:3px 9px;border-radius:6px;pointer-events:none;box-shadow:0 4px 14px rgba(0,0,0,.35);";
    tag.style.top = Math.max(8, r.top - 28) + "px";
    tag.style.left = Math.min(window.innerWidth - 180, Math.max(8, r.left)) + "px";
    document.body.appendChild(tag);
  } catch {}

  await new Promise((r) => setTimeout(r, 140));
  if (clickIt) {
    try { el.click(); } catch {}
  }
  setTimeout(() => {
    try {
      el.style.outline = prevOutline;
      el.style.outlineOffset = prevOutlineOffset;
      el.style.boxShadow = prevBoxShadow;
      if (tag) tag.remove();
    } catch {}
  }, 700);
}

function findScopedButtons(anchorEl, selectorList, onlyVisible = true) {
  if (!anchorEl || !Array.isArray(selectorList) || selectorList.length === 0) return [];
  let node = anchorEl.parentElement;
  for (let depth = 0; depth < 8 && node && node !== document.body; depth += 1) {
    const tag = (node.tagName || "").toLowerCase();
    const cls = String(node.className || "").toLowerCase();
    const looksLikeTurn =
      tag === "article" ||
      tag.includes("message") ||
      tag.includes("response") ||
      tag.includes("turn") ||
      node.getAttribute("role") === "listitem" ||
      /message|response|turn|generation|output|result|card/.test(cls);
    const hits = [];
    for (const s of selectorList) {
      try {
        const list = node.querySelectorAll(s);
        for (const el of list) {
          if (!onlyVisible || isVisible(el)) hits.push(el);
        }
      } catch {}
    }
    if (hits.length > 0 && (looksLikeTurn || depth >= 3)) {
      return Array.from(new Set(hits));
    }
    node = node.parentElement;
  }
  return [];
}

async function runJobInGeminiDom(job, hydratedRefs, remoteSelectors) {
  const sel = mergeSelectors(remoteSelectors);
  lastJobId = job.id;
  const captureMode = job.captureMode || "auto";
  const silentMode = job.backgroundMode !== false;
  currentJobSilentMode = silentMode;

  if (job.resetChatFirst || job.resetSessionBeforeSend) {
    const newChatBtn = findFirstDeep([
      'a[aria-label*="New chat" i]',
      'button[aria-label*="New chat" i]',
      'button[aria-label*="New conversation" i]',
      'button[aria-label*="محادثة جديدة"]',
      'a[data-test-id="new-chat-button"]',
      'button[aria-label*="Start over" i]',
    ], true);
    if (newChatBtn) {
      updateLiveBanner(
        job.switchedProject
          ? "تبديل عمل: فتح جلسة محادثة معزولة تلقائياً..."
          : "تنظيف الجلسة: فتح محادثة جديدة نظيفة تلقائياً...",
        "#38bdf8",
      );
      try { newChatBtn.click(); } catch {}
      await waitForCondition(() => Boolean(findFirstDeep(sel.editorSelectors, true)), 3000, 150);
    }
  }

  updateLiveBanner(
    silentMode
      ? "جسر سِفر (صامت): تجهيز اللوحة..."
      : "جسر سِفر v2.3 Turbo: البحث عن مربع الكتابة في " + location.hostname + "...",
    "#0284c7",
  );

  const promptText =
    "Generate a crisp 2D anime/manhwa webtoon illustration matching the attached character & background reference sheets strictly (NO text, NO speech bubbles, aspect ratio " +
    (job.aspectRatio || "2:3") +
    "):\\n\\n" +
    (job.prompt || job.compactPrompt || "");
  lastPromptText = promptText;

  const quotaBefore = checkQuotaBanner(sel);
  if (quotaBefore) {
    updateLiveBanner("توقف: نفدت حصة الحساب في الموقع.", "#f59e0b", 6000);
    await chrome.runtime.sendMessage({ type: "SIFR_QUOTA_HIT", jobId: job.id, reason: quotaBefore, host: location.hostname });
    return;
  }

  const editor = findFirstDeep(sel.editorSelectors, true);
  if (!editor) {
    updateLiveBanner("لم يتم العثور على مربع الكتابة — استخدم زر المعايرة.", "#ef4444", 5000);
    showAssistantHud(
      "لم يتم العثور على مربع الكتابة في " + location.hostname + ". اضغط «معايرة (5 نقرات)» أو انسخ البرومبت يدوياً.",
      job.id,
      promptText,
    );
    throw new Error("تعذّر العثور على مربع الكتابة — استخدم زر معايرة (5 نقرات) في صفحة الموقع.");
  }

  await highlightAndClick(editor, "نقرة 2/5: مربع الكتابة", "#38bdf8", true);
  editor.focus();
  await new Promise((r) => setTimeout(r, 80));

  if (Array.isArray(hydratedRefs) && hydratedRefs.length > 0) {
    updateLiveBanner("1/5: جارٍ إرفاق " + hydratedRefs.length + " صور مرجعية...", "#0284c7");
    const files = hydratedRefs.map((ref, idx) => {
      const ext = ref.mime.includes("png") ? "png" : "jpg";
      return base64ToFile(ref.base64, ref.mime, "ref-" + (idx + 1) + "." + ext);
    });
    await attachFilesToEditor(editor, files, sel);
  }

  updateLiveBanner("2/5: جارٍ لصق النص داخل المربع...", "#0284c7");
  insertTextIntoEditor(editor, promptText);
  await waitForCondition(
    () => ((editor.textContent || editor.value || "").trim().length >= Math.min(24, promptText.length)),
    800,
    90,
  );

  const beforeSrcs = new Set(collectVisibleGeneratedImages(false).map((x) => x.src));
  const beforeMenuBtns = new Set(
    (sel.downloadMenuSelectors || []).flatMap((s) => queryAllDeep(s).filter((el) => isVisible(el)))
  );
  const beforeDownloadBtns = new Set(
    sel.downloadButtonSelectors.flatMap((s) => queryAllDeep(s).filter((el) => isVisible(el)))
  );

  const sendBtn = await waitForCondition(() => findFirstDeep(sel.sendSelectors, true), 2500, 140);

  if (sendBtn && !sendBtn.disabled && sendBtn.getAttribute("aria-disabled") !== "true") {
    await highlightAndClick(sendBtn, "نقرة 3/5: زر الإرسال", "#22c55e", true);
  } else {
    updateLiveBanner("3/5: إرسال النص بزر Enter...", "#22c55e");
    editor.focus();
    editor.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true }));
    editor.dispatchEvent(new KeyboardEvent("keyup", { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true }));
  }

  updateLiveBanner("جسر سِفر Turbo: بانتظار ظهور الصورة المولّدة...", "#f59e0b");

  let clickedDownload = false;
  let triedDownloadAt = 0;
  const deadline = Date.now() + 95_000;
  while (Date.now() < deadline) {
    await waitForDomMutation(1100, () => {
      const imgs = collectVisibleGeneratedImages(true);
      if (imgs.some((x) => !beforeSrcs.has(x.src))) return true;
      if (checkQuotaBanner(sel)) return true;
      return false;
    });

    const checkDone = await chrome.runtime.sendMessage({ type: "SIFR_CHECK_JOB_DONE", jobId: job.id }).catch(() => null);
    if (checkDone?.done) {
      updateLiveBanner("تم التقاط الصورة وإرسالها إلى الاستوديو!", "#10b981", 3500);
      return;
    }

    const quotaNow = checkQuotaBanner(sel);
    if (quotaNow) {
      updateLiveBanner("توقف: نفدت حصة الحساب في الموقع.", "#f59e0b", 6000);
      await chrome.runtime.sendMessage({ type: "SIFR_QUOTA_HIT", jobId: job.id, reason: quotaNow, host: location.hostname });
      return;
    }

    const afterImgs = collectVisibleGeneratedImages(true);
    const fresh = afterImgs.find((x) => !beforeSrcs.has(x.src));

    // Step A: Try native Download button first when available (captures crispest full-res file), or wait in downloads-watch mode
    if ((captureMode === "downloads-watch" || (captureMode === "auto" && fresh)) && !clickedDownload) {
      const scopedDlBtns = fresh ? findScopedButtons(fresh.el, sel.downloadButtonSelectors, true) : [];
      const currentDlBtns = sel.downloadButtonSelectors.flatMap((s) => queryAllDeep(s).filter((el) => isVisible(el)));
      let targetDlBtn =
        scopedDlBtns[scopedDlBtns.length - 1] ||
        currentDlBtns.find((b) => !beforeDownloadBtns.has(b)) ||
        (fresh ? findLastVisibleDeep(sel.downloadButtonSelectors) : null);

      if (!targetDlBtn && Array.isArray(sel.downloadMenuSelectors) && sel.downloadMenuSelectors.length > 0) {
        const scopedMenuBtns = fresh ? findScopedButtons(fresh.el, sel.downloadMenuSelectors, true) : [];
        const currentMenuBtns = sel.downloadMenuSelectors.flatMap((s) => queryAllDeep(s).filter((el) => isVisible(el)));
        const menuBtn =
          scopedMenuBtns[scopedMenuBtns.length - 1] ||
          currentMenuBtns.find((b) => !beforeMenuBtns.has(b)) ||
          (fresh ? findLastVisibleDeep(sel.downloadMenuSelectors) : null);
        if (menuBtn) {
          await highlightAndClick(menuBtn, "نقرة 4/5: فتح القائمة (...)", "#f59e0b", true);
          await waitForCondition(
            () => sel.downloadButtonSelectors.some((s) => queryAllDeep(s).some((el) => isVisible(el))),
            900,
            100,
          );
          const afterMenuScoped = fresh ? findScopedButtons(fresh.el, sel.downloadButtonSelectors, true) : [];
          const afterMenuDlBtns = sel.downloadButtonSelectors.flatMap((s) => queryAllDeep(s).filter((el) => isVisible(el)));
          targetDlBtn =
            afterMenuScoped[afterMenuScoped.length - 1] ||
            afterMenuDlBtns.find((b) => !beforeDownloadBtns.has(b)) ||
            findLastVisibleDeep(sel.downloadButtonSelectors);
        }
      }

      if (targetDlBtn) {
        clickedDownload = true;
        triedDownloadAt = Date.now();
        await highlightAndClick(targetDlBtn, "نقرة 5/5: زر التنزيل Download", "#10b981", true);
        updateLiveBanner("جارٍ التقاط الملف الكامل الدقة...", "#0284c7");
        const doneHit = await waitForCondition(async () => {
          const d = await chrome.runtime.sendMessage({ type: "SIFR_CHECK_JOB_DONE", jobId: job.id }).catch(() => null);
          return Boolean(d?.done);
        }, 7200, 250);
        if (doneHit) {
          updateLiveBanner("تم التقاط التنزيل الكامل وإرساله للاستوديو!", "#10b981", 3500);
          return;
        }
      }
    }

    // Step B: In auto or dom-image mode, grab directly from DOM/SW once download isn't intercepted or immediately for dom-image
    const readyForDomFallback =
      captureMode === "dom-image" ||
      (captureMode === "auto" && (!clickedDownload || Date.now() - triedDownloadAt >= 7000));
    if (fresh && captureMode !== "downloads-watch" && readyForDomFallback) {
      try {
        // Give progressive images a brief settle window to reach final full resolution
        if (fresh.el && (!fresh.el.complete || (fresh.el.naturalWidth || 0) < 512)) {
          await waitForCondition(() => Boolean(fresh.el.complete && (fresh.el.naturalWidth || 0) >= 512), 1100, 150);
        }
        updateLiveBanner("تم اكتشاف الصورة الجديدة! جارٍ إرسالها للاستوديو...", "#10b981");
        const finalSrc = (fresh.el && (fresh.el.currentSrc || fresh.el.src)) || fresh.src;
        const dataUrl = await imageSrcToDataUrl(finalSrc);
        await chrome.runtime.sendMessage({
          type: "SIFR_JOB_RESULT",
          jobId: job.id,
          imageDataUrl: dataUrl,
        });
        updateLiveBanner("نجح الإرسال: الصورة وصلت إلى الاستوديو!", "#10b981", 3500);
        return;
      } catch (domErr) {
        console.warn("DOM image fetch fallback issue:", domErr);
      }
    }
  }

  updateLiveBanner("انتهت المهلة — استخدم الشريط المساعد بالأسفل.", "#f59e0b", 5000);
  showAssistantHud(
    "انتهت المهلة. إذا اكتملت الصورة أو نزّلتها على جهازك، اضغط «التقاط آخر تنزيل» أو «اختيار ملف صورة».",
    job.id,
    promptText,
  );
  throw new Error("انتهت مهلة انتظار الصورة — استخدم «التقاط آخر تنزيل» أو «التقاط من الصفحة» في الشريط المساعد.");
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === "SIFR_EXECUTE_GEMINI_JOB" && msg.job) {
    void runJobInGeminiDom(msg.job, msg.hydratedRefs || [], msg.selectors || null)
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: String(err?.message || err) }));
    return true;
  }
  if (msg?.type === "SIFR_ENTER_CALIBRATION") {
    startCalibrationMode();
    sendResponse({ ok: true });
    return false;
  }
  if (msg?.type === "SIFR_CAPTURE_LATEST_IMAGE") {
    void captureAndSendLatestImage(msg.jobId || lastJobId)
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: String(err?.message || err) }));
    return true;
  }
  return false;
});

function pingBridgeServiceWorkerWake() {
  try {
    chrome.runtime.sendMessage({ type: "SIFR_PING_WAKE" }).catch(() => {});
  } catch {}
}
pingBridgeServiceWorkerWake();
setInterval(pingBridgeServiceWorkerWake, 18000);
}`;

  const readmeAr = `تعليمات تثبيت إضافة «جسر سِفر الشامل v2.3.0 Turbo (5 نقرات + جلب خلفي بلا CORS + تعافي تلقائي)»:
1. فك الضغط عن هذا المجلد على جهازك.
2. افتح Chrome واكتب: chrome://extensions ← فعّل وضع المطور ← Load unpacked ← اختر المجلد.
3. مهم لالتقاط الملفات المنزّلة تلقائياً: افتح تفاصيل الإضافة (Details) وفعّل خيار «Allow access to file URLs» (السماح بالوصول إلى عناوين URL للملفات).
4. افتح أي موقع توليد صور (Gemini أو Whisk أو Flow أو Grok أو غيره)، ثم اضغط أيقونة الإضافة ← «معايرة الموقع المفتوح (5 نقرات)» وحدد:
   (1) زر رفع المراجع (+)  (2) مربع البرومبت  (3) زر الإرسال  (4) زر القائمة (...) لفتح خيار التنزيل (أو تخطّي)  (5) زر التنزيل Download.
5. فعّل خيار «تنزيل حقيبة مراجع اللوحة» ليتم حفظ البرومبت والسكربت والصور المرجعية تلقائياً في Downloads/Sifr-Panels/، كما يتوفر زر «تصفير الطابور» و«إيقاف وتصفير الكل» داخل الإضافة مباشرة.`;

  zip.file("manifest.json", JSON.stringify(manifest, null, 2));
  zip.file("popup.html", popupHtml);
  zip.file("popup.js", popupJs);
  zip.file("background.js", backgroundJs);
  zip.file("content-gemini.js", contentGeminiJs);
  zip.file("README-AR.txt", readmeAr);

  return await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}
