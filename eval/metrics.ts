import type { TransactionDraft } from "@/lib/ai/schemas";
import { JAKARTA_TIMEZONE } from "@/lib/date";

export interface ExpectedChatTx {
  amount: number;
  type: "expense" | "income";
  category: string | null;
  account: string | null;
  date: string; // YYYY-MM-DD (Asia/Jakarta)
}

export interface ChatEvalCase {
  id: string;
  text: string;
  now: string;
  category: string;
  expected: {
    transactions: ExpectedChatTx[];
    isNonTransaction: boolean;
  };
}

export interface ChatCaseScore {
  id: string;
  text: string;
  isNonTransaction: boolean;
  nonTransactionCorrect: boolean;
  expectedTxCount: number;
  actualTxCount: number;
  countExact: boolean;
  amountMatches: number;
  dateMatches: number;
  accountMatches: number;
  categoryMatches: number;
  latencyMs: number;
  inputTokens: number;
  outputTokens: number;
  error?: string;
  reasons: string[];
}

export interface ChatEvalReport {
  totalCases: number;
  errorCount: number;
  expectedTxTotal: number;
  amountAccuracyPct: number;
  dateAccuracyPct: number;
  accountAccuracyPct: number;
  categoryAccuracyPct: number;
  nonTransactionAccuracyPct: number;
  p50LatencyMs: number;
  p95LatencyMs: number;
  avgInputTokens: number;
  avgOutputTokens: number;
  avgCostUsd: number;
  failures: Array<{ id: string; text: string; reasons: string[] }>;
}

/**
 * Menghitung persentil ke-p (0..100) dari array angka.
 */
export function percentile(values: ReadonlyArray<number>, p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)
  );
  return sorted[idx] ?? 0;
}

/**
 * Estimasi biaya USD untuk model gemini-2.5-flash ($0.30/1M input, $2.50/1M output).
 */
export function estimateGeminiFlashCostUsd(
  inputTokens: number,
  outputTokens: number
): number {
  const inputCost = (inputTokens / 1_000_000) * 0.3;
  const outputCost = (outputTokens / 1_000_000) * 2.5;
  return inputCost + outputCost;
}

/**
 * Mengonversi timestamp ISO UTC menjadi tanggal YYYY-MM-DD dalam zona Asia/Jakarta.
 */
export function utcIsoToJakartaYmd(utcIso: string): string {
  const date = new Date(utcIso);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: JAKARTA_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function sameOptionalText(
  a: string | null | undefined,
  b: string | null | undefined
): boolean {
  const normA = a?.trim().toLowerCase() ?? null;
  const normB = b?.trim().toLowerCase() ?? null;
  return normA === normB;
}

export function scoreChatCase(
  evalCase: ChatEvalCase,
  actualDrafts: ReadonlyArray<TransactionDraft>,
  meta: {
    latencyMs: number;
    inputTokens: number;
    outputTokens: number;
    error?: string;
  }
): ChatCaseScore {
  const reasons: string[] = [];

  if (meta.error) {
    reasons.push(`error: ${meta.error}`);
    return {
      id: evalCase.id,
      text: evalCase.text,
      isNonTransaction: evalCase.expected.isNonTransaction,
      nonTransactionCorrect: false,
      expectedTxCount: evalCase.expected.transactions.length,
      actualTxCount: 0,
      countExact: false,
      amountMatches: 0,
      dateMatches: 0,
      accountMatches: 0,
      categoryMatches: 0,
      latencyMs: meta.latencyMs,
      inputTokens: meta.inputTokens,
      outputTokens: meta.outputTokens,
      error: meta.error,
      reasons,
    };
  }

  if (evalCase.expected.isNonTransaction) {
    const ok = actualDrafts.length === 0;
    if (!ok) {
      reasons.push(
        `non-tx expected 0 drafts, got ${actualDrafts.length}`
      );
    }
    return {
      id: evalCase.id,
      text: evalCase.text,
      isNonTransaction: true,
      nonTransactionCorrect: ok,
      expectedTxCount: 0,
      actualTxCount: actualDrafts.length,
      countExact: ok,
      amountMatches: 0,
      dateMatches: 0,
      accountMatches: 0,
      categoryMatches: 0,
      latencyMs: meta.latencyMs,
      inputTokens: meta.inputTokens,
      outputTokens: meta.outputTokens,
      reasons,
    };
  }

  const expectedTxs = evalCase.expected.transactions;
  const countExact = actualDrafts.length === expectedTxs.length;
  if (!countExact) {
    reasons.push(
      `count: expected ${expectedTxs.length}, got ${actualDrafts.length}`
    );
  }

  let amountMatches = 0;
  let dateMatches = 0;
  let accountMatches = 0;
  let categoryMatches = 0;

  for (let i = 0; i < expectedTxs.length; i += 1) {
    const exp = expectedTxs[i]!;
    const act = actualDrafts[i];
    if (!act) continue;

    if (act.amount === exp.amount) {
      amountMatches += 1;
    } else {
      reasons.push(`tx[${i}] amount: expected ${exp.amount}, got ${act.amount}`);
    }

    const actDate = utcIsoToJakartaYmd(act.occurredAt);
    if (actDate === exp.date) {
      dateMatches += 1;
    } else {
      reasons.push(`tx[${i}] date: expected ${exp.date}, got ${actDate}`);
    }

    if (sameOptionalText(act.accountName, exp.account)) {
      accountMatches += 1;
    } else {
      reasons.push(
        `tx[${i}] account: expected ${exp.account}, got ${act.accountName}`
      );
    }

    if (sameOptionalText(act.categoryName, exp.category)) {
      categoryMatches += 1;
    } else {
      reasons.push(
        `tx[${i}] category: expected ${exp.category}, got ${act.categoryName}`
      );
    }
  }

  return {
    id: evalCase.id,
    text: evalCase.text,
    isNonTransaction: false,
    nonTransactionCorrect: false,
    expectedTxCount: expectedTxs.length,
    actualTxCount: actualDrafts.length,
    countExact,
    amountMatches,
    dateMatches,
    accountMatches,
    categoryMatches,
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

export function aggregateChatReport(
  scores: ReadonlyArray<ChatCaseScore>
): ChatEvalReport {
  const totalCases = scores.length;
  const errorCount = scores.filter((s) => Boolean(s.error)).length;

  let expectedTxTotal = 0;
  let amountMatches = 0;
  let dateMatches = 0;
  let accountMatches = 0;
  let categoryMatches = 0;

  let nonTxTotal = 0;
  let nonTxCorrect = 0;

  const latencies: number[] = [];
  let sumIn = 0;
  let sumOut = 0;

  for (const s of scores) {
    if (s.isNonTransaction) {
      nonTxTotal += 1;
      if (s.nonTransactionCorrect) nonTxCorrect += 1;
    } else {
      expectedTxTotal += s.expectedTxCount;
      amountMatches += s.amountMatches;
      dateMatches += s.dateMatches;
      accountMatches += s.accountMatches;
      categoryMatches += s.categoryMatches;
    }
    latencies.push(s.latencyMs);
    sumIn += s.inputTokens;
    sumOut += s.outputTokens;
  }

  const avgInputTokens = totalCases > 0 ? Math.round(sumIn / totalCases) : 0;
  const avgOutputTokens = totalCases > 0 ? Math.round(sumOut / totalCases) : 0;

  return {
    totalCases,
    errorCount,
    expectedTxTotal,
    amountAccuracyPct: pct(amountMatches, expectedTxTotal),
    dateAccuracyPct: pct(dateMatches, expectedTxTotal),
    accountAccuracyPct: pct(accountMatches, expectedTxTotal),
    categoryAccuracyPct: pct(categoryMatches, expectedTxTotal),
    nonTransactionAccuracyPct: pct(nonTxCorrect, nonTxTotal),
    p50LatencyMs: percentile(latencies, 50),
    p95LatencyMs: percentile(latencies, 95),
    avgInputTokens,
    avgOutputTokens,
    avgCostUsd: estimateGeminiFlashCostUsd(avgInputTokens, avgOutputTokens),
    failures: scores
      .filter((s) => s.reasons.length > 0)
      .map((s) => ({ id: s.id, text: s.text, reasons: s.reasons })),
  };
}
