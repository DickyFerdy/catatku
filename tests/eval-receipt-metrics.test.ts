import { describe, expect, it } from "vitest";
import type { ReceiptDraft } from "@/lib/receipt/schemas";
import {
  aggregateReceiptReport,
  scoreReceiptCase,
  type ReceiptEvalCase,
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
});
