import crypto from "node:crypto";
import type { NextFunction, Request, Response } from "express";

const COOKIE_NAME = "sifr_studio_session";
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const RATE_LIMIT_WINDOW_MS = 5 * 60 * 1000;
const RATE_LIMIT_MAX_FAILS = 10;

const inMemorySigningSecret = crypto.randomBytes(32).toString("hex");
const failedAttemptsByIp = new Map<string, { count: number; resetAt: number }>();

export interface DockerAuthConfig {
  enabled: boolean;
  username: string;
  password: string;
  sessionSecret: string;
}

export function getDockerAuthConfig(): DockerAuthConfig {
  const username = (process.env.STUDIO_AUTH_USER || "").trim();
  const password = process.env.STUDIO_AUTH_PASSWORD || "";
  const envSecret = (process.env.STUDIO_SESSION_SECRET || "").trim();
  const enabled = Boolean(username && password);
  return {
    enabled,
    username,
    password,
    sessionSecret: envSecret.length >= 16 ? envSecret : inMemorySigningSecret,
  };
}

function sha256Equal(a: string, b: string): boolean {
  const ha = crypto.createHash("sha256").update(a, "utf8").digest();
  const hb = crypto.createHash("sha256").update(b, "utf8").digest();
  return crypto.timingSafeEqual(ha, hb);
}

function signSession(cfg: DockerAuthConfig, expiresAt: number): string {
  const payload = `${expiresAt}.${cfg.username}`;
  const sig = crypto
    .createHmac("sha256", cfg.sessionSecret)
    .update(payload, "utf8")
    .digest("base64url");
  return `${expiresAt}.${sig}`;
}

function verifySessionCookie(cfg: DockerAuthConfig, rawToken: string | undefined): boolean {
  if (!rawToken) return false;
  const dot = rawToken.indexOf(".");
  if (dot <= 0) return false;
  const expStr = rawToken.slice(0, dot);
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || exp <= Date.now()) return false;
  const expected = signSession(cfg, exp);
  return sha256Equal(rawToken, expected);
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

function isHttpsRequest(req: Request): boolean {
  if (req.secure) return true;
  const proto = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim().toLowerCase();
  return proto === "https";
}

function isSameOriginMutation(req: Request): boolean {
  const origin = String(req.headers.origin || "").trim();
  if (!origin) return true;
  try {
    const originHost = new URL(origin).host.toLowerCase();
    const hostHeader = String(req.headers["x-forwarded-host"] || req.headers.host || "")
      .split(",")[0]
      .trim()
      .toLowerCase();
    return Boolean(hostHeader && originHost === hostHeader);
  } catch {
    return false;
  }
}

function getClientIp(req: Request): string {
  const fwd = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
  return fwd || req.ip || req.socket?.remoteAddress || "unknown";
}

function isRateLimited(ip: string): boolean {
  const now = Date.now();
  const entry = failedAttemptsByIp.get(ip);
  if (!entry) return false;
  if (now >= entry.resetAt) {
    failedAttemptsByIp.delete(ip);
    return false;
  }
  return entry.count >= RATE_LIMIT_MAX_FAILS;
}

function recordFailure(ip: string): void {
  const now = Date.now();
  const entry = failedAttemptsByIp.get(ip);
  if (!entry || now >= entry.resetAt) {
    failedAttemptsByIp.set(ip, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
  } else {
    entry.count += 1;
  }
}

function renderLoginPageHtml(errorMessage = ""): string {
  const safeError = errorMessage
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>تسجيل الدخول — سِفر استوديو المانهوا</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      display: grid;
      place-items: center;
      background: #0f1115;
      color: #f4f4f5;
      font-family: system-ui, -apple-system, "Segoe UI", Tahoma, Arial, sans-serif;
      padding: 20px;
    }
    .card {
      width: 100%;
      max-width: 390px;
      background: #171a21;
      border: 1px solid #2a2f3a;
      border-radius: 16px;
      padding: 28px;
      box-shadow: 0 24px 60px rgba(0,0,0,0.45);
    }
    h1 {
      margin: 0 0 6px;
      font-size: 22px;
      font-weight: 700;
    }
    p.sub {
      margin: 0 0 22px;
      font-size: 13px;
      color: #a1a1aa;
      line-height: 1.5;
    }
    label {
      display: block;
      font-size: 12px;
      color: #d4d4d8;
      margin-bottom: 6px;
    }
    input {
      width: 100%;
      padding: 11px 12px;
      margin-bottom: 14px;
      border-radius: 10px;
      border: 1px solid #323846;
      background: #0f1115;
      color: #f4f4f5;
      font-size: 14px;
      outline: none;
    }
    input:focus {
      border-color: #d97706;
    }
    button {
      width: 100%;
      padding: 12px;
      border: 0;
      border-radius: 10px;
      background: #d97706;
      color: #0b0d11;
      font-size: 14px;
      font-weight: 700;
      cursor: pointer;
    }
    button:hover { background: #f59e0b; }
    .err {
      margin-bottom: 14px;
      padding: 10px 12px;
      border-radius: 10px;
      background: rgba(239, 68, 68, 0.14);
      border: 1px solid rgba(239, 68, 68, 0.35);
      color: #fca5a5;
      font-size: 12.5px;
    }
  </style>
</head>
<body>
  <main class="card">
    <h1>سِفر — استوديو المانهوا</h1>
    <p class="sub">هذه النسخة محمية بتسجيل دخول. أدخل اسم المستخدم وكلمة المرور للمتابعة.</p>
    ${safeError ? `<div class="err">${safeError}</div>` : ""}
    <form method="POST" action="/api/auth/login" autocomplete="on">
      <label for="username">اسم المستخدم</label>
      <input id="username" name="username" type="text" required autocomplete="username" autofocus />
      <label for="password">كلمة المرور</label>
      <input id="password" name="password" type="password" required autocomplete="current-password" />
      <button type="submit">دخول للاستوديو</button>
    </form>
  </main>
</body>
</html>`;
}

export function createDockerAuthRouterHandlers() {
  const loginPage = (_req: Request, res: Response) => {
    const cfg = getDockerAuthConfig();
    if (!cfg.enabled) {
      return res.redirect(302, "/");
    }
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    return res.status(200).send(renderLoginPageHtml());
  };

  const loginSubmit = (req: Request, res: Response) => {
    const cfg = getDockerAuthConfig();
    if (!cfg.enabled) {
      return res.json({ ok: true, enabled: false });
    }
    if (!isSameOriginMutation(req)) {
      return res.status(403).json({ error: "طلب غير مصرح به من نطاق مختلف." });
    }
    const ip = getClientIp(req);
    const wantsJson =
      req.headers.accept?.includes("application/json") ||
      String(req.headers["content-type"] || "").includes("application/json");

    if (isRateLimited(ip)) {
      const msg = "محاولات كثيرة فاشلة. انتظر 5 دقائق ثم أعد المحاولة.";
      if (wantsJson) return res.status(429).json({ error: msg });
      return res.status(429).send(renderLoginPageHtml(msg));
    }

    const body = req.body && typeof req.body === "object" ? req.body : {};
    const username = typeof body.username === "string" ? body.username.trim() : "";
    const password = typeof body.password === "string" ? body.password : "";

    const validUser = sha256Equal(username, cfg.username);
    const validPass = sha256Equal(password, cfg.password);
    if (!validUser || !validPass) {
      recordFailure(ip);
      const msg = "اسم المستخدم أو كلمة المرور غير صحيحة.";
      if (wantsJson) return res.status(401).json({ error: msg });
      return res.status(401).send(renderLoginPageHtml(msg));
    }

    failedAttemptsByIp.delete(ip);
    const token = signSession(cfg, Date.now() + SESSION_TTL_MS);
    const secureFlag = isHttpsRequest(req) ? "; Secure" : "";
    res.setHeader(
      "Set-Cookie",
      `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}${secureFlag}`,
    );

    if (wantsJson) {
      return res.json({ ok: true, username: cfg.username });
    }
    return res.redirect(302, "/");
  };

  const logout = (req: Request, res: Response) => {
    const secureFlag = isHttpsRequest(req) ? "; Secure" : "";
    res.setHeader(
      "Set-Cookie",
      `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secureFlag}`,
    );
    if (req.headers.accept?.includes("application/json")) {
      return res.json({ ok: true });
    }
    return res.redirect(302, "/login");
  };

  const status = (req: Request, res: Response) => {
    const cfg = getDockerAuthConfig();
    if (!cfg.enabled) {
      return res.json({ enabled: false, authenticated: true });
    }
    const cookies = parseCookies(req.headers.cookie);
    const authenticated = verifySessionCookie(cfg, cookies[COOKIE_NAME]);
    return res.json({ enabled: true, authenticated, username: authenticated ? cfg.username : null });
  };

  return { loginPage, loginSubmit, logout, status };
}

export function createDockerAuthMiddleware(isValidBridgeToken: (req: Request) => boolean) {
  return (req: Request, res: Response, next: NextFunction) => {
    const cfg = getDockerAuthConfig();
    if (!cfg.enabled) return next();

    const p = req.path;

    // Public health & auth endpoints
    if (
      p === "/api/health" ||
      p === "/login" ||
      p === "/api/auth/login" ||
      p === "/api/auth/logout" ||
      p === "/api/auth/status" ||
      p === "/api/telegram/webhook"
    ) {
      return next();
    }

    // Allow Chrome extension bridge requests authenticated via X-Bridge-Token / Bearer
    if (p.startsWith("/api/bridge/")) {
      if (req.method === "OPTIONS" || isValidBridgeToken(req)) {
        return next();
      }
    }

    const cookies = parseCookies(req.headers.cookie);
    const authenticated = verifySessionCookie(cfg, cookies[COOKIE_NAME]);
    if (authenticated) {
      if (["POST", "PUT", "PATCH", "DELETE"].includes(req.method) && !isSameOriginMutation(req)) {
        return res.status(403).json({ error: "طلب مرفوض لحماية الجلسة (Origin mismatch)." });
      }
      return next();
    }

    // Block unauthenticated access
    if (p.startsWith("/api/")) {
      return res.status(401).json({
        error: "يجب تسجيل الدخول أولاً.",
        authRequired: true,
      });
    }
    if (p === "/favicon.ico" || p === "/favicon.svg") {
      return next();
    }
    return res.redirect(302, "/login");
  };
}
