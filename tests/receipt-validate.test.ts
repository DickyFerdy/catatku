import { describe, expect, it, vi } from "vitest";
import { extractReceipt, type ExtractReceiptDeps } from "@/lib/receipt/extract";
import type { ReceiptDraft } from "@/lib/receipt/schemas";
import { validateReceiptDraft } from "@/lib/receipt/validate";

describe("validateReceiptDraft", () => {
  const now = new Date("2026-12-02T05:00:00.000Z");

  const baseDraft: ReceiptDraft = {
    merchant: "Indomaret",
    occurredAt: "2026-12-01T05:00:00.000Z",
    items: [
      { name: "Roti", qty: 2, unitPrice: 10000, subtotal: 20000 },
      { name: "Susu", qty: 1, unitPrice: 15000, subtotal: 15000 },
    ],
    discount: 5000,
    tax: 3000,
    serviceFee: 0,
    total: 33000,
    categoryId: null,
    categoryName: null,
    accountId: null,
    accountName: null,
    strategy: "A",
    warnings: [],
  };

  it("passes clean receipt with matching items total and valid date/amount", () => {
    const res = validateReceiptDraft(baseDraft, now);
    expect(res.computedItemsTotal).toBe(35000);
    expect(res.expectedTotal).toBe(33000);
    expect(res.warnings).toEqual([]);
  });

  it("flags mismatch between computed items total and receipt total", () => {
    const res = validateReceiptDraft(
      { ...baseDraft, total: 40000 },
      now
    );
    expect(res.warnings.some((w) => w.includes("tidak cocok dengan total struk"))).toBe(
      true
    );
  });

  it("flags line item qty * unitPrice mismatch and missing prices", () => {
    const res = validateReceiptDraft(
      {
        ...baseDraft,
        items: [
          { name: "Roti", qty: 2, unitPrice: 10000, subtotal: 25000 },
          { name: "Kopi", qty: 1, unitPrice: null, subtotal: null },
        ],
      },
      now
    );
    expect(res.warnings.some((w) => w.includes("qty × harga satuan"))).toBe(
      true
    );
    expect(
      res.warnings.some((w) => w.includes("harganya belum terbaca"))
    ).toBe(true);
  });

  it("flags future date and zero/large receipt totals", () => {
    const tomorrow = new Date(now.getTime() + 24 * 60 * 60 * 1000);
    const res = validateReceiptDraft(
      {
        ...baseDraft,
        occurredAt: tomorrow.toISOString(),
        total: 0,
      },
      now
    );
    expect(res.warnings).toContain("Tanggal transaksi berada di masa depan.");
    expect(res.warnings).toContain("Nominal 0 atau negatif, periksa kembali.");
  });

  it("attaches receipt validation warnings inside extractReceipt", async () => {
    const deps: ExtractReceiptDeps = {
      client: {
        models: {
          generateContent: vi.fn().mockResolvedValue({
            text: JSON.stringify({
              merchant: "Toko Contoh",
              dateText: "01/12/2026",
              items: [
                { name: "Item A", qty: 1, unitPrice: 10000, subtotal: 10000 },
              ],
              discount: 0,
              tax: 0,
              serviceFee: 0,
              total: 25000,
              warnings: [],
            }),
          }),
        },
      } as unknown as ExtractReceiptDeps["client"],
    };

    const result = await extractReceipt(
      { buffer: Buffer.from("jpeg"), mimeType: "image/jpeg" },
      { now, accounts: [], categories: [] },
      deps
    );

    expect(
      result.draft.warnings.some((w) =>
        w.includes("tidak cocok dengan total struk")
      )
    ).toBe(true);
  });
});
