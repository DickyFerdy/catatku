import type { ReceiptDraft } from "@/lib/receipt/schemas";
import {
  estimateGeminiFlashCostUsd,
  percentile,
  utcIsoToJakartaYmd,
} from "./metrics";

export interface ExpectedReceiptItem {
  name: string;
  qty: number;
  unitPrice: number;
  subtotal: number;
}

export interface ReceiptEvalCase {
  id: string;
  imagePath: string;
  condition: string;
  expected: {
    merchant: string;
    date: string; // YYYY-MM-DD (Asia/Jakarta)
    items: ExpectedReceiptItem[];
    discount: number;
    tax: number;
    serviceFee: number;
    total: number;
  };
}

export interface ReceiptCaseScore {
  id: string;
  condition: string;
  totalExact: boolean;
  dateExact: boolean;
  merchantExact: boolean;
  itemPrecision: number;
  itemRecall: number;
  itemF1: number;
  matchedItems: number;
  expectedItems: number;
  actualItems: number;
  latencyMs: number;
  inputTokens: number;
  outputTokens: number;
  warningCount: number;
  error?: string;
  reasons: string[];
}

export interface ReceiptEvalReport {
  strategy: "A" | "B";
  totalCases: number;
  errorCount: number;
  totalAccuracyPct: number;
  dateAccuracyPct: number;
  merchantAccuracyPct: number;
  avgItemF1Pct: number;
  p50LatencyMs: number;
  p95LatencyMs: number;
  avgInputTokens: number;
  avgOutputTokens: number;
  avgCostUsd: number;
  byCondition: Record<
    string,
    { cases: number; totalExact: number; avgItemF1Pct: number }
  >;
  failures: Array<{ id: string; condition: string; reasons: string[] }>;
}

function normalizeText(s: string | null | undefined): string {
  return (s ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function namesMatch(expectedName: string, actualName: string): boolean {
  const a = normalizeText(expectedName);
  const b = normalizeText(actualName);
  if (!a || !b) return false;
  if (a === b) return true;
  if (a.length >= 4 && b.length >= 4) {
    return a.includes(b) || b.includes(a);
  }
  return false;
}

function computeItemF1(
  expectedItems: ReadonlyArray<ExpectedReceiptItem>,
  actualItems: ReceiptDraft["items"]
): {
  matched: number;
  precision: number;
  recall: number;
  f1: number;
} {
  const usedActual = new Set<number>();
  let matched = 0;

  for (const exp of expectedItems) {
    for (let j = 0; j < actualItems.length; j += 1) {
      if (usedActual.has(j)) continue;
      const act = actualItems[j]!;
      const actualSubtotal =
        act.subtotal ??
        (act.unitPrice !== null ? Math.round(act.qty * act.unitPrice) : null);

      if (actualSubtotal === exp.subtotal && namesMatch(exp.name, act.name)) {
        usedActual.add(j);
        matched += 1;
        break;
      }
    }
  }

  const precision = actualItems.length > 0 ? matched / actualItems.length : 0;
  const recall = expectedItems.length > 0 ? matched / expectedItems.length : 0;
  const f1 =
    precision + recall > 0
      ? (2 * precision * recall) / (precision + recall)
      : 0;

  return { matched, precision, recall, f1 };
}

export function scoreReceiptCase(
  evalCase: ReceiptEvalCase,
  actualDraft: ReceiptDraft | null,
  meta: {
    latencyMs: number;
    inputTokens: number;
    outputTokens: number;
    error?: string;
  }
): ReceiptCaseScore {
  const reasons: string[] = [];

  if (meta.error || !actualDraft) {
    reasons.push(`error: ${meta.error ?? "no draft"}`);
    return {
      id: evalCase.id,
      condition: evalCase.condition,
      totalExact: false,
      dateExact: false,
      merchantExact: false,
      itemPrecision: 0,
      itemRecall: 0,
      itemF1: 0,
      matchedItems: 0,
      expectedItems: evalCase.expected.items.length,
      actualItems: 0,
      latencyMs: meta.latencyMs,
      inputTokens: meta.inputTokens,
      outputTokens: meta.outputTokens,
      warningCount: 0,
      error: meta.error ?? "no draft",
      reasons,
    };
  }

  const totalExact = actualDraft.total === evalCase.expected.total;
  if (!totalExact) {
    reasons.push(
      `total: expected ${evalCase.expected.total}, got ${actualDraft.total}`
    );
  }

  const actualDate = utcIsoToJakartaYmd(actualDraft.occurredAt);
  const dateExact = actualDate === evalCase.expected.date;
  if (!dateExact) {
    reasons.push(`date: expected ${evalCase.expected.date}, got ${actualDate}`);
  }

  const merchantExact =
    normalizeText(actualDraft.merchant) ===
    normalizeText(evalCase.expected.merchant);
  if (!merchantExact) {
    reasons.push(
      `merchant: expected "${evalCase.expected.merchant}", got "${actualDraft.merchant}"`
    );
  }

  const { matched, precision, recall, f1 } = computeItemF1(
    evalCase.expected.items,
    actualDraft.items
  );
  if (f1 < 1) {
    reasons.push(
      `items F1: ${(f1 * 100).toFixed(1)}% (${matched}/${evalCase.expected.items.length} expected, ${actualDraft.items.length} actual)`
    );
  }

  return {
    id: evalCase.id,
    condition: evalCase.condition,
    totalExact,
    dateExact,
    merchantExact,
    itemPrecision: precision,
    itemRecall: recall,
    itemF1: f1,
    matchedItems: matched,
    expectedItems: evalCase.expected.items.length,
    actualItems: actualDraft.items.length,
    latencyMs: meta.latencyMs,
    inputTokens: meta.inputTokens,
    outputTokens: meta.outputTokens,
    warningCount: actualDraft.warnings.length,
    reasons,
  };
}

function pct(num: number, den: number): number {
  if (den === 0) return 0;
  return Math.round((num / den) * 1000) / 10;
}

export function aggregateReceiptReport(
  strategy: "A" | "B",
  scores: ReadonlyArray<ReceiptCaseScore>
): ReceiptEvalReport {
  const totalCases = scores.length;
  const errorCount = scores.filter((s) => Boolean(s.error)).length;

  let totalExactCount = 0;
  let dateExactCount = 0;
  let merchantExactCount = 0;
  let f1Sum = 0;
  let sumIn = 0;
  let sumOut = 0;
  const latencies: number[] = [];

  const condMap = new Map<
    string,
    { cases: number; totalExact: number; f1Sum: number }
  >();

  for (const s of scores) {
    if (s.totalExact) totalExactCount += 1;
    if (s.dateExact) dateExactCount += 1;
    if (s.merchantExact) merchantExactCount += 1;
    f1Sum += s.itemF1;
    sumIn += s.inputTokens;
    sumOut += s.outputTokens;
    latencies.push(s.latencyMs);

    const existing = condMap.get(s.condition) ?? {
      cases: 0,
      totalExact: 0,
      f1Sum: 0,
    };
    existing.cases += 1;
    if (s.totalExact) existing.totalExact += 1;
    existing.f1Sum += s.itemF1;
    condMap.set(s.condition, existing);
  }

  const byCondition: ReceiptEvalReport["byCondition"] = {};
  for (const [cond, stats] of condMap.entries()) {
    byCondition[cond] = {
      cases: stats.cases,
      totalExact: stats.totalExact,
      avgItemF1Pct:
        stats.cases > 0 ? Math.round((stats.f1Sum / stats.cases) * 1000) / 10 : 0,
    };
  }

  const avgInputTokens = totalCases > 0 ? Math.round(sumIn / totalCases) : 0;
  const avgOutputTokens = totalCases > 0 ? Math.round(sumOut / totalCases) : 0;

  return {
    strategy,
    totalCases,
    errorCount,
    totalAccuracyPct: pct(totalExactCount, totalCases),
    dateAccuracyPct: pct(dateExactCount, totalCases),
    merchantAccuracyPct: pct(merchantExactCount, totalCases),
    avgItemF1Pct:
      totalCases > 0 ? Math.round((f1Sum / totalCases) * 1000) / 10 : 0,
    p50LatencyMs: percentile(latencies, 50),
    p95LatencyMs: percentile(latencies, 95),
    avgInputTokens,
    avgOutputTokens,
    avgCostUsd: estimateGeminiFlashCostUsd(avgInputTokens, avgOutputTokens),
    byCondition,
    failures: scores
      .filter((s) => s.reasons.length > 0)
      .map((s) => ({ id: s.id, condition: s.condition, reasons: s.reasons })),
  };
}

export interface ReceiptStrategyComparison {
  strategyA: ReceiptEvalReport;
  strategyB: ReceiptEvalReport;
  deltaBMinusA: {
    totalAccuracyPct: number;
    dateAccuracyPct: number;
    merchantAccuracyPct: number;
    avgItemF1Pct: number;
    p50LatencyMs: number;
    p95LatencyMs: number;
    avgInputTokens: number;
    avgOutputTokens: number;
    avgCostUsd: number;
    errorCount: number;
  };
  byCondition: Record<
    string,
    {
      cases: number;
      aTotalExact: number;
      bTotalExact: number;
      aAvgItemF1Pct: number;
      bAvgItemF1Pct: number;
    }
  >;
  recommendedStrategy: "A" | "B";
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function round6(n: number): number {
  return Math.round(n * 1_000_000) / 1_000_000;
}

/**
 * Membandingkan laporan evaluasi Strategi A vs Strategi B secara konsisten
 * (akurasi, Item F1, latency, token, estimasi biaya, dan pemecahan per kondisi).
 */
export function compareReceiptReports(
  reportA: ReceiptEvalReport,
  reportB: ReceiptEvalReport
): ReceiptStrategyComparison {
  const allConditions = Array.from(
    new Set([
      ...Object.keys(reportA.byCondition),
      ...Object.keys(reportB.byCondition),
    ])
  ).sort();

  const byCondition: ReceiptStrategyComparison["byCondition"] = {};
  for (const cond of allConditions) {
    const a = reportA.byCondition[cond];
    const b = reportB.byCondition[cond];
    byCondition[cond] = {
      cases: Math.max(a?.cases ?? 0, b?.cases ?? 0),
      aTotalExact: a?.totalExact ?? 0,
      bTotalExact: b?.totalExact ?? 0,
      aAvgItemF1Pct: a?.avgItemF1Pct ?? 0,
      bAvgItemF1Pct: b?.avgItemF1Pct ?? 0,
    };
  }

  let recommendedStrategy: "A" | "B" = "A";
  if (reportB.totalAccuracyPct > reportA.totalAccuracyPct) {
    recommendedStrategy = "B";
  } else if (reportB.totalAccuracyPct === reportA.totalAccuracyPct) {
    if (reportB.avgItemF1Pct > reportA.avgItemF1Pct) {
      recommendedStrategy = "B";
    } else if (
      reportB.avgItemF1Pct === reportA.avgItemF1Pct &&
      reportB.p50LatencyMs < reportA.p50LatencyMs
    ) {
      recommendedStrategy = "B";
    }
  }

  return {
    strategyA: reportA,
    strategyB: reportB,
    deltaBMinusA: {
      totalAccuracyPct: round1(
        reportB.totalAccuracyPct - reportA.totalAccuracyPct
      ),
      dateAccuracyPct: round1(
        reportB.dateAccuracyPct - reportA.dateAccuracyPct
      ),
      merchantAccuracyPct: round1(
        reportB.merchantAccuracyPct - reportA.merchantAccuracyPct
      ),
      avgItemF1Pct: round1(reportB.avgItemF1Pct - reportA.avgItemF1Pct),
      p50LatencyMs: Math.round(reportB.p50LatencyMs - reportA.p50LatencyMs),
      p95LatencyMs: Math.round(reportB.p95LatencyMs - reportA.p95LatencyMs),
      avgInputTokens: Math.round(
        reportB.avgInputTokens - reportA.avgInputTokens
      ),
      avgOutputTokens: Math.round(
        reportB.avgOutputTokens - reportA.avgOutputTokens
      ),
      avgCostUsd: round6(reportB.avgCostUsd - reportA.avgCostUsd),
      errorCount: reportB.errorCount - reportA.errorCount,
    },
    byCondition,
    recommendedStrategy,
  };
}
