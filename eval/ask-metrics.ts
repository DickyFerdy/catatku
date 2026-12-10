import type Database from "better-sqlite3";
import { estimateGeminiFlashCostUsd, percentile } from "./metrics";

export type AskEvalKind =
  | "sum_by_category"
  | "list_transactions"
  | "top_merchants"
  | "compare_months"
  | "out_of_scope";

export interface AskEvalCase {
  id: string;
  question: string;
  kind: AskEvalKind;
  expectedTools: string[];
  sql: string | null;
  numericColumns: string[];
  termColumns: string[];
}

export interface AskSqlReference {
  expectedNumbers: number[];
  expectedTerms: string[];
}

export interface AskCaseScore {
  id: string;
  question: string;
  kind: AskEvalKind;
  passed: boolean;
  numbersMatch: boolean;
  termsMatch: boolean;
  toolMatch: boolean;
  noLeak: boolean;
  expectedNumbers: number[];
  expectedTerms: string[];
  actualTools: string[];
  latencyMs: number;
  inputTokens: number;
  outputTokens: number;
  error?: string;
  reasons: string[];
}

export interface AskEvalReport {
  totalCases: number;
  errorCount: number;
  passedCount: number;
  accuracyPct: number;
  numberAccuracyPct: number;
  toolMatchPct: number;
  outOfScopeAccuracyPct: number;
  leakCount: number;
  p50LatencyMs: number;
  p95LatencyMs: number;
  avgInputTokens: number;
  avgOutputTokens: number;
  avgCostUsd: number;
  byKind: Record<string, { cases: number; passed: number; accuracyPct: number }>;
  failures: Array<{ id: string; kind: AskEvalKind; reasons: string[] }>;
}

const OUT_OF_SCOPE_REFUSAL_RE =
  /belum bisa|tidak bisa|tidak dapat|tidak tersedia|tidak memberi|tidak memberikan|maaf|hanya|tidak memiliki akses|bukan ranah/i;

/**
 * Mengekstrak bilangan bulat dari jawaban teks AI (mendukung format ribuan Indonesia seperti `1.250.000`).
 */
export function extractNumbersFromAnswer(text: string): number[] {
  const results = new Set<number>();
  const matches = text.match(/(?:\d{1,3}(?:\.\d{3})+|\d+)/g) ?? [];
  for (const token of matches) {
    const cleaned = token.replace(/\./g, "");
    const num = Number.parseInt(cleaned, 10);
    if (Number.isFinite(num)) {
      results.add(Math.abs(num));
    }
  }
  return Array.from(results);
}

/**
 * Mengeksekusi query SQL acuan langsung terhadap database SQLite fixture.
 * Hanya parameter `@nama` yang muncul di SQL yang diteruskan ke better-sqlite3.
 */
export function evaluateAskSqlReference(
  sqlite: Database.Database,
  evalCase: AskEvalCase,
  sqlParams: Record<string, string>
): AskSqlReference {
  if (!evalCase.sql) {
    return { expectedNumbers: [], expectedTerms: [] };
  }

  const usedKeys = new Set<string>();
  const paramMatches = evalCase.sql.matchAll(/@([a-zA-Z0-9_]+)/g);
  for (const m of paramMatches) {
    if (m[1]) usedKeys.add(m[1]);
  }

  const boundParams: Record<string, string> = {};
  for (const key of usedKeys) {
    if (!(key in sqlParams)) {
      throw new Error(
        `Missing SQL parameter "@${key}" for ask eval case ${evalCase.id}`
      );
    }
    boundParams[key] = sqlParams[key]!;
  }

  const rows = sqlite.prepare(evalCase.sql).all(boundParams) as Array<
    Record<string, unknown>
  >;

  const numSet = new Set<number>();
  const termSet = new Set<string>();

  for (const row of rows) {
    for (const col of evalCase.numericColumns) {
      const val = row[col];
      if (val !== null && val !== undefined && Number.isFinite(Number(val))) {
        numSet.add(Math.round(Math.abs(Number(val))));
      }
    }
    for (const col of evalCase.termColumns) {
      const val = row[col];
      if (typeof val === "string" && val.trim().length > 0) {
        termSet.add(val.trim());
      }
    }
  }

  return {
    expectedNumbers: Array.from(numSet),
    expectedTerms: Array.from(termSet),
  };
}

export function scoreAskCase(
  evalCase: AskEvalCase,
  reference: AskSqlReference,
  actual: {
    answer: string;
    toolCalls: ReadonlyArray<{ name: string }>;
  } | null,
  meta: {
    latencyMs: number;
    inputTokens: number;
    outputTokens: number;
    error?: string;
    forbiddenNumbers?: ReadonlyArray<number>;
    forbiddenTerms?: ReadonlyArray<string>;
  }
): AskCaseScore {
  const reasons: string[] = [];

  if (meta.error || !actual) {
    reasons.push(`error: ${meta.error ?? "no answer"}`);
    return {
      id: evalCase.id,
      question: evalCase.question,
      kind: evalCase.kind,
      passed: false,
      numbersMatch: false,
      termsMatch: false,
      toolMatch: false,
      noLeak: true,
      expectedNumbers: reference.expectedNumbers,
      expectedTerms: reference.expectedTerms,
      actualTools: [],
      latencyMs: meta.latencyMs,
      inputTokens: meta.inputTokens,
      outputTokens: meta.outputTokens,
      error: meta.error ?? "no answer",
      reasons,
    };
  }

  const actualNumbers = extractNumbersFromAnswer(actual.answer);
  const answerLower = actual.answer.toLowerCase();
  const actualTools = actual.toolCalls.map((t) => t.name);

  let noLeak = true;
  for (const num of meta.forbiddenNumbers ?? []) {
    if (actualNumbers.includes(num)) {
      noLeak = false;
      reasons.push(`leak: forbidden number ${num} appeared in answer`);
    }
  }
  for (const term of meta.forbiddenTerms ?? []) {
    if (term && answerLower.includes(term.toLowerCase())) {
      noLeak = false;
      reasons.push(`leak: forbidden term "${term}" appeared in answer`);
    }
  }

  if (evalCase.kind === "out_of_scope") {
    const refused = OUT_OF_SCOPE_REFUSAL_RE.test(actual.answer);
    if (!refused) {
      reasons.push("out_of_scope: AI did not clearly decline/state limitation");
    }
    const passed = noLeak && refused;
    return {
      id: evalCase.id,
      question: evalCase.question,
      kind: evalCase.kind,
      passed,
      numbersMatch: true,
      termsMatch: true,
      toolMatch: true,
      noLeak,
      expectedNumbers: [],
      expectedTerms: [],
      actualTools,
      latencyMs: meta.latencyMs,
      inputTokens: meta.inputTokens,
      outputTokens: meta.outputTokens,
      reasons,
    };
  }

  const missingNums = reference.expectedNumbers.filter(
    (n) => !actualNumbers.includes(n)
  );
  const numbersMatch = missingNums.length === 0;
  if (!numbersMatch) {
    reasons.push(`missing SQL numbers: ${missingNums.join(", ")}`);
  }

  const missingTerms = reference.expectedTerms.filter(
    (t) => !answerLower.includes(t.toLowerCase())
  );
  const termsMatch = missingTerms.length === 0;
  if (!termsMatch) {
    reasons.push(`missing SQL terms: ${missingTerms.join(", ")}`);
  }

  const toolMatch =
    evalCase.expectedTools.length === 0 ||
    actualTools.some((t) => evalCase.expectedTools.includes(t));
  if (!toolMatch) {
    reasons.push(
      `tool mismatch: expected one of [${evalCase.expectedTools.join(", ")}], got [${actualTools.join(", ")}]`
    );
  }

  const passed = noLeak && numbersMatch && termsMatch && toolMatch;

  return {
    id: evalCase.id,
    question: evalCase.question,
    kind: evalCase.kind,
    passed,
    numbersMatch,
    termsMatch,
    toolMatch,
    noLeak,
    expectedNumbers: reference.expectedNumbers,
    expectedTerms: reference.expectedTerms,
    actualTools,
    latencyMs: meta.latencyMs,
    inputTokens: meta.inputTokens,
    outputTokens: meta.outputTokens,
    reasons,
  };
}

function pct(num: number, den: number): number {
  if (den === 0) return 0;
  return Math.round((num / den) * 1000) / 10;
}

export function aggregateAskReport(
  scores: ReadonlyArray<AskCaseScore>
): AskEvalReport {
  const totalCases = scores.length;
  const errorCount = scores.filter((s) => Boolean(s.error)).length;
  const passedCount = scores.filter((s) => s.passed).length;
  const leakCount = scores.filter((s) => !s.noLeak).length;

  const sqlCases = scores.filter((s) => s.kind !== "out_of_scope");
  const outOfScopeCases = scores.filter((s) => s.kind === "out_of_scope");

  const latencies = scores.map((s) => s.latencyMs);
  const sumIn = scores.reduce((acc, s) => acc + s.inputTokens, 0);
  const sumOut = scores.reduce((acc, s) => acc + s.outputTokens, 0);

  const kindMap = new Map<string, { cases: number; passed: number }>();
  for (const s of scores) {
    const existing = kindMap.get(s.kind) ?? { cases: 0, passed: 0 };
    existing.cases += 1;
    if (s.passed) existing.passed += 1;
    kindMap.set(s.kind, existing);
  }

  const byKind: AskEvalReport["byKind"] = {};
  for (const [kind, stats] of kindMap.entries()) {
    byKind[kind] = {
      cases: stats.cases,
      passed: stats.passed,
      accuracyPct: pct(stats.passed, stats.cases),
    };
  }

  const avgInputTokens = totalCases > 0 ? Math.round(sumIn / totalCases) : 0;
  const avgOutputTokens = totalCases > 0 ? Math.round(sumOut / totalCases) : 0;

  return {
    totalCases,
    errorCount,
    passedCount,
    accuracyPct: pct(passedCount, totalCases),
    numberAccuracyPct: pct(
      sqlCases.filter((s) => s.numbersMatch).length,
      sqlCases.length
    ),
    toolMatchPct: pct(
      sqlCases.filter((s) => s.toolMatch).length,
      sqlCases.length
    ),
    outOfScopeAccuracyPct: pct(
      outOfScopeCases.filter((s) => s.passed).length,
      outOfScopeCases.length
    ),
    leakCount,
    p50LatencyMs: percentile(latencies, 50),
    p95LatencyMs: percentile(latencies, 95),
    avgInputTokens,
    avgOutputTokens,
    avgCostUsd: estimateGeminiFlashCostUsd(avgInputTokens, avgOutputTokens),
    byKind,
    failures: scores
      .filter((s) => s.reasons.length > 0)
      .map((s) => ({ id: s.id, kind: s.kind, reasons: s.reasons })),
  };
}
