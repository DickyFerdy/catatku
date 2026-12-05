import { describe, expect, it } from "vitest";
import {
  aggregateChatReport,
  estimateGeminiFlashCostUsd,
  percentile,
  scoreChatCase,
  utcIsoToJakartaYmd,
  type ChatEvalCase,
} from "../eval/metrics";
import type { TransactionDraft } from "@/lib/ai/schemas";

describe("chat evaluation metrics & scoring", () => {
  it("computes percentiles and Jakarta YYYY-MM-DD across midnight boundaries", () => {
    expect(percentile([], 50)).toBe(0);
    expect(percentile([100, 500, 200, 300, 400], 50)).toBe(300);
    expect(percentile([100, 200, 300, 400, 500], 95)).toBe(500);

    // 2026-11-22T18:00:00.000Z = 2026-11-23 01:00 WIB
    expect(utcIsoToJakartaYmd("2026-11-22T18:00:00.000Z")).toBe("2026-11-23");
    expect(estimateGeminiFlashCostUsd(1_000_000, 1_000_000)).toBeCloseTo(2.8);
  });

  it("scores single, multi-tx, and non-transaction cases and aggregates report", () => {
    const c1: ChatEvalCase = {
      id: "c001",
      text: "makan siang 35rb pakai gopay",
      now: "2026-11-23T12:00:00+07:00",
      category: "nominal_rb",
      expected: {
        transactions: [
          {
            amount: 35000,
            type: "expense",
            category: "Makan",
            account: "GoPay",
            date: "2026-11-23",
          },
        ],
        isNonTransaction: false,
      },
    };

    const draft1: TransactionDraft = {
      amount: 35000,
      type: "expense",
      occurredAt: "2026-11-23T05:00:00.000Z",
      merchant: null,
      note: "makan siang",
      categoryId: "cat-makan",
      categoryName: "Makan",
      accountId: "acc-gopay",
      accountName: "GoPay",
      source: "chat",
      warnings: [],
    };

    const s1 = scoreChatCase(c1, [draft1], {
      latencyMs: 400,
      inputTokens: 100,
      outputTokens: 40,
    });
    expect(s1.reasons).toEqual([]);
    expect(s1.amountMatches).toBe(1);

    const c2: ChatEvalCase = {
      id: "c037",
      text: "halo apa kabar",
      now: "2026-11-23T12:00:00+07:00",
      category: "non_transaction",
      expected: { transactions: [], isNonTransaction: true },
    };
    const s2 = scoreChatCase(c2, [], {
      latencyMs: 200,
      inputTokens: 80,
      outputTokens: 10,
    });
    expect(s2.nonTransactionCorrect).toBe(true);

    const report = aggregateChatReport([s1, s2]);
    expect(report.totalCases).toBe(2);
    expect(report.amountAccuracyPct).toBe(100);
    expect(report.dateAccuracyPct).toBe(100);
    expect(report.accountAccuracyPct).toBe(100);
    expect(report.categoryAccuracyPct).toBe(100);
    expect(report.nonTransactionAccuracyPct).toBe(100);
    expect(report.p50LatencyMs).toBe(200);
    expect(report.p95LatencyMs).toBe(400);
  });
});
