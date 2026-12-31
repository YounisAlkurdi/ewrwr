import type { DatabaseSync } from "node:sqlite";
import { assertNonEmptyString, nowIso } from "../domain/entities";
import { InvariantViolationError, ValidationError } from "../domain/errors";
import { roundUsd } from "./providerTypes";

export type LedgerStatus = "charged" | "cached" | "failed" | "blocked";
export type LedgerKind = "text" | "image";

export interface LedgerEntry {
  id: number;
  projectId: string;
  chapterId: string | null;
  kind: LedgerKind;
  providerId: string;
  model: string;
  cacheKey: string;
  status: LedgerStatus;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  savedUsd: number;
  note: string;
  createdAt: string;
}

export interface ProjectSpendSummary {
  projectId: string;
  maxUsd: number | null;
  spentUsd: number;
  savedUsd: number;
  remainingUsd: number | null;
  chargedCalls: number;
  cachedCalls: number;
  failedCalls: number;
  blockedCalls: number;
}

interface LedgerRow {
  id: number;
  project_id: string;
  chapter_id: string | null;
  kind: string;
  provider_id: string;
  model: string;
  cache_key: string;
  status: string;
  input_tokens: number;
  output_tokens: number;
  cost_usd: number;
  saved_usd: number;
  note: string;
  created_at: string;
}

export function applyCostLedgerSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS project_budgets (
      project_id TEXT PRIMARY KEY,
      max_usd REAL NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS cost_ledger (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id TEXT NOT NULL,
      chapter_id TEXT,
      kind TEXT NOT NULL,
      provider_id TEXT NOT NULL,
      model TEXT NOT NULL,
      cache_key TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL,
      input_tokens INTEGER NOT NULL DEFAULT 0,
      output_tokens INTEGER NOT NULL DEFAULT 0,
      cost_usd REAL NOT NULL DEFAULT 0,
      saved_usd REAL NOT NULL DEFAULT 0,
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_cost_ledger_project ON cost_ledger(project_id, id DESC);
  `);
}

/**
 * Persistent SQLite budget guardrail and cost/savings ledger.
 * Blocks uncached paid calls cleanly once a project's budget cap is reached,
 * while still allowing $0 cache hits to serve freely.
 */
export class CostLedger {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
    applyCostLedgerSchema(db);
  }

  setBudget(projectId: string, maxUsd: number): { projectId: string; maxUsd: number; updatedAt: string } {
    const pid = assertNonEmptyString(projectId, "projectId", 160);
    if (typeof maxUsd !== "number" || !Number.isFinite(maxUsd) || maxUsd < 0) {
      throw new ValidationError("حد الميزانية (maxUsd) يجب أن يكون رقماً غير سالب.", { maxUsd });
    }
    const cleanMax = roundUsd(maxUsd);
    const updatedAt = nowIso();
    this.db
      .prepare(
        `INSERT INTO project_budgets (project_id, max_usd, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(project_id) DO UPDATE SET max_usd = excluded.max_usd, updated_at = excluded.updated_at`,
      )
      .run(pid, cleanMax, updatedAt);
    return { projectId: pid, maxUsd: cleanMax, updatedAt };
  }

  getBudget(projectId: string): number | null {
    const row = this.db
      .prepare(`SELECT max_usd FROM project_budgets WHERE project_id = ?`)
      .get(projectId) as { max_usd?: number } | undefined;
    return typeof row?.max_usd === "number" ? roundUsd(row.max_usd) : null;
  }

  record(input: {
    projectId: string;
    chapterId?: string | null;
    kind: LedgerKind;
    providerId: string;
    model: string;
    cacheKey?: string;
    status: LedgerStatus;
    inputTokens?: number;
    outputTokens?: number;
    costUsd?: number;
    savedUsd?: number;
    note?: string;
  }): void {
    this.db
      .prepare(
        `INSERT INTO cost_ledger (
          project_id, chapter_id, kind, provider_id, model, cache_key,
          status, input_tokens, output_tokens, cost_usd, saved_usd, note, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.projectId,
        input.chapterId ?? null,
        input.kind,
        input.providerId,
        input.model,
        input.cacheKey ?? "",
        input.status,
        Math.max(0, Math.floor(input.inputTokens ?? 0)),
        Math.max(0, Math.floor(input.outputTokens ?? 0)),
        roundUsd(input.costUsd ?? 0),
        roundUsd(input.savedUsd ?? 0),
        (input.note ?? "").slice(0, 300),
        nowIso(),
      );
  }

  assertWithinBudget(
    projectId: string,
    estimatedCostUsd: number,
    meta: { chapterId?: string | null; kind: LedgerKind; providerId: string; model: string; cacheKey: string },
  ): void {
    const maxUsd = this.getBudget(projectId);
    if (maxUsd === null) return;
    const summary = this.getProjectSpendSummary(projectId);
    const projected = roundUsd(summary.spentUsd + Math.max(0, estimatedCostUsd));
    if (projected > maxUsd) {
      this.record({
        projectId,
        chapterId: meta.chapterId,
        kind: meta.kind,
        providerId: meta.providerId,
        model: meta.model,
        cacheKey: meta.cacheKey,
        status: "blocked",
        costUsd: 0,
        savedUsd: 0,
        note: `تجاوز الميزانية (${projected}$ > ${maxUsd}$)`,
      });
      throw new InvariantViolationError(
        `تم إيقاف النداء لتجاوز ميزانية المشروع: المنفق ${summary.spentUsd}$ + المتوقع ${roundUsd(estimatedCostUsd)}$ يتجاوز السقف ${maxUsd}$.`,
        { projectId, spentUsd: summary.spentUsd, estimatedCostUsd: roundUsd(estimatedCostUsd), maxUsd },
      );
    }
  }

  getProjectSpendSummary(projectId: string): ProjectSpendSummary {
    const rows = this.db
      .prepare(
        `SELECT status, COUNT(*) AS cnt, COALESCE(SUM(cost_usd), 0) AS spent, COALESCE(SUM(saved_usd), 0) AS saved
         FROM cost_ledger WHERE project_id = ? GROUP BY status`,
      )
      .all(projectId) as Array<{ status: string; cnt: number; spent: number; saved: number }>;

    let spentUsd = 0;
    let savedUsd = 0;
    let chargedCalls = 0;
    let cachedCalls = 0;
    let failedCalls = 0;
    let blockedCalls = 0;

    for (const r of rows) {
      spentUsd += Number(r.spent || 0);
      savedUsd += Number(r.saved || 0);
      if (r.status === "charged") chargedCalls += Number(r.cnt || 0);
      if (r.status === "cached") cachedCalls += Number(r.cnt || 0);
      if (r.status === "failed") failedCalls += Number(r.cnt || 0);
      if (r.status === "blocked") blockedCalls += Number(r.cnt || 0);
    }

    const cleanSpent = roundUsd(spentUsd);
    const cleanSaved = roundUsd(savedUsd);
    const maxUsd = this.getBudget(projectId);
    const remainingUsd = maxUsd === null ? null : roundUsd(Math.max(0, maxUsd - cleanSpent));

    return {
      projectId,
      maxUsd,
      spentUsd: cleanSpent,
      savedUsd: cleanSaved,
      remainingUsd,
      chargedCalls,
      cachedCalls,
      failedCalls,
      blockedCalls,
    };
  }

  getEntries(projectId: string, limit = 50): LedgerEntry[] {
    const safeLimit = Math.max(1, Math.min(500, Math.floor(limit)));
    const rows = this.db
      .prepare(
        `SELECT id, project_id, chapter_id, kind, provider_id, model, cache_key,
                status, input_tokens, output_tokens, cost_usd, saved_usd, note, created_at
         FROM cost_ledger WHERE project_id = ? ORDER BY id DESC LIMIT ?`,
      )
      .all(projectId, safeLimit) as unknown as LedgerRow[];
    return rows.map((r) => ({
      id: r.id,
      projectId: r.project_id,
      chapterId: r.chapter_id,
      kind: r.kind as LedgerKind,
      providerId: r.provider_id,
      model: r.model,
      cacheKey: r.cache_key,
      status: r.status as LedgerStatus,
      inputTokens: r.input_tokens,
      outputTokens: r.output_tokens,
      costUsd: roundUsd(r.cost_usd),
      savedUsd: roundUsd(r.saved_usd),
      note: r.note,
      createdAt: r.created_at,
    }));
  }
}
