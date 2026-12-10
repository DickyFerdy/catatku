import { describe, expect, it } from "vitest";
import type { ReceiptDraft } from "@/lib/receipt/schemas";
import {
  aggregateReceiptReport,
  compareReceiptReports,
  scoreReceiptCase,
  type ReceiptEvalCase,
  type ReceiptEvalReport,
} from "../eval/receipt-metrics";

describe("receipt evaluation metrics & scoring", () => {
  const sampleCase: ReceiptEvalCase = {
    id: "r013",
    imagePath: "eval/receipts/r013.jpg",
    condition: "banyak_item",
    expected: {
      merchant: "SUPERMARKET CONTOH 13",
      date: "2026-11-12",
      items: [
        { name: "BERAS 5KG", qty: 1, unitPrice: 72000, subtotal: 72000 },
        {
          name: "BAWANG MERAH 250G",
          qty: 1,
          unitPrice: 12000,
          subtotal: 12000,
        },
      ],
      discount: 0,
      tax: 0,
      serviceFee: 0,
      total: 84000,
    },
  };

  it("scores exact receipt match with Item F1 = 1", () => {
    const draft: ReceiptDraft = {
      merchant: "Supermarket Contoh 13",
      occurredAt: "2026-11-12T05:00:00.000Z",
      items: [
        { name: "BERAS 5KG", qty: 1, unitPrice: 72000, subtotal: 72000 },
        {
          name: "BAWANG MERAH 250",
          qty: 1,
          unitPrice: 12000,
          subtotal: 12000,
        },
      ],
      discount: 0,
      tax: 0,
      serviceFee: 0,
      total: 84000,
      categoryId: null,
      categoryName: null,
      accountId: null,
      accountName: null,
      strategy: "A",
      warnings: [],
    };

    const score = scoreReceiptCase(sampleCase, draft, {
      latencyMs: 1200,
      inputTokens: 400,
      outputTokens: 100,
    });

    expect(score.totalExact).toBe(true);
    expect(score.dateExact).toBe(true);
    expect(score.merchantExact).toBe(true);
    expect(score.itemF1).toBe(1);
    expect(score.reasons).toEqual([]);
  });

  it("scores partial item F1, mismatched total, and error cases, then aggregates", () => {
    const partialDraft: ReceiptDraft = {
      merchant: "SUPERMARKET CONTOH 13",
      occurredAt: "2026-11-12T05:00:00.000Z",
      items: [
        { name: "BERAS 5KG", qty: 1, unitPrice: 72000, subtotal: 72000 },
      ],
      discount: 0,
      tax: 0,
      serviceFee: 0,
      total: 72000,
      categoryId: null,
      categoryName: null,
      accountId: null,
      accountName: null,
      strategy: "A",
      warnings: [],
    };

    const s1 = scoreReceiptCase(sampleCase, partialDraft, {
      latencyMs: 1000,
      inputTokens: 300,
      outputTokens: 80,
    });
    expect(s1.totalExact).toBe(false);
    expect(s1.itemPrecision).toBe(1);
    expect(s1.itemRecall).toBe(0.5);
    expect(s1.itemF1).toBeCloseTo(2 / 3);

    const sErr = scoreReceiptCase(
      { ...sampleCase, id: "r007", condition: "thermal_pudar" },
      null,
      {
        latencyMs: 500,
        inputTokens: 0,
        outputTokens: 0,
        error: "Rate limit",
      }
    );
    expect(sErr.error).toBe("Rate limit");

    const report = aggregateReceiptReport("A", [s1, sErr]);
    expect(report.totalCases).toBe(2);
    expect(report.errorCount).toBe(1);
    expect(report.totalAccuracyPct).toBe(0);
    expect(report.byCondition["banyak_item"]?.cases).toBe(1);
    expect(report.byCondition["thermal_pudar"]?.cases).toBe(1);
  });

  it("compares Strategy A and Strategy B reports with deltas and recommendation", () => {
    const reportA: ReceiptEvalReport = {
      strategy: "A",
      totalCases: 10,
      errorCount: 1,
      totalAccuracyPct: 80,
      dateAccuracyPct: 90,
      merchantAccuracyPct: 80,
      avgItemF1Pct: 85.5,
      p50LatencyMs: 2500,
      p95LatencyMs: 4200,
      avgInputTokens: 600,
      avgOutputTokens: 90,
      avgCostUsd: 0.000405,
      byCondition: {
        normal: { cases: 5, totalExact: 5, avgItemF1Pct: 95 },
        miring: { cases: 5, totalExact: 3, avgItemF1Pct: 76 },
      },
      failures: [],
    };

    const reportB: ReceiptEvalReport = {
      strategy: "B",
      totalCases: 10,
      errorCount: 2,
      totalAccuracyPct: 70,
      dateAccuracyPct: 80,
      merchantAccuracyPct: 60,
      avgItemF1Pct: 65,
      p50LatencyMs: 4800,
      p95LatencyMs: 9100,
      avgInputTokens: 320,
      avgOutputTokens: 85,
      avgCostUsd: 0.00028,
      byCondition: {
        normal: { cases: 5, totalExact: 5, avgItemF1Pct: 90 },
        miring: { cases: 5, totalExact: 2, avgItemF1Pct: 40 },
      },
      failures: [],
    };

    const cmp = compareReceiptReports(reportA, reportB);

    expect(cmp.recommendedStrategy).toBe("A");
    expect(cmp.deltaBMinusA.totalAccuracyPct).toBe(-10);
    expect(cmp.deltaBMinusA.avgItemF1Pct).toBe(-20.5);
    expect(cmp.deltaBMinusA.p50LatencyMs).toBe(2300);
    expect(cmp.deltaBMinusA.avgInputTokens).toBe(-280);
    expect(cmp.deltaBMinusA.errorCount).toBe(1);
    expect(cmp.byCondition["miring"]).toEqual({
      cases: 5,
      aTotalExact: 3,
      bTotalExact: 2,
      aAvgItemF1Pct: 76,
      bAvgItemF1Pct: 40,
    });

    const tieBreaker = compareReceiptReports(reportA, {
      ...reportA,
      strategy: "B",
      avgItemF1Pct: 90,
    });
    expect(tieBreaker.recommendedStrategy).toBe("B");
  });
});
