import { describe, expect, it, vi } from "vitest";
import { parseChat, type ParseChatDeps } from "@/lib/parsing/chat";
import {
  UNUSUAL_AMOUNT_THRESHOLD,
  validateTransactionDraft,
} from "@/lib/parsing/validate-draft";

describe("validateTransactionDraft", () => {
  const now = new Date("2026-11-29T05:00:00.000Z"); // 12:00 WIB

  it("flags null, zero, and unusually large amounts", () => {
    expect(
      validateTransactionDraft(
        { amount: null, occurredAt: now.toISOString(), warnings: [] },
        now
      )
    ).toContain("Nominal tidak terbaca atau perlu diisi manual.");

    expect(
      validateTransactionDraft(
        { amount: 0, occurredAt: now.toISOString(), warnings: [] },
        now
      )
    ).toContain("Nominal 0 atau negatif, periksa kembali.");

    const largeWarnings = validateTransactionDraft(
      {
        amount: UNUSUAL_AMOUNT_THRESHOLD,
        occurredAt: now.toISOString(),
        warnings: [],
      },
      now
    );
    expect(largeWarnings.some((w) => w.includes("Nominal sangat besar"))).toBe(
      true
    );
  });

  it("flags future dates and dates older than 1 year", () => {
    const tomorrow = new Date(now.getTime() + 24 * 60 * 60 * 1000);
    expect(
      validateTransactionDraft(
        { amount: 35000, occurredAt: tomorrow.toISOString(), warnings: [] },
        now
      )
    ).toContain("Tanggal transaksi berada di masa depan.");

    const twoYearsAgo = new Date(now.getTime() - 730 * 24 * 60 * 60 * 1000);
    expect(
      validateTransactionDraft(
        { amount: 35000, occurredAt: twoYearsAgo.toISOString(), warnings: [] },
        now
      ).some((w) => w.includes("lebih dari 1 tahun"))
    ).toBe(true);
  });

  it("deduplicates warnings and passes clean drafts with no warnings", () => {
    expect(
      validateTransactionDraft(
        { amount: 35000, occurredAt: now.toISOString(), warnings: [] },
        now
      )
    ).toEqual([]);

    const deduped = validateTransactionDraft(
      {
        amount: null,
        occurredAt: now.toISOString(),
        warnings: ["Nominal tidak terbaca atau perlu diisi manual."],
      },
      now
    );
    expect(deduped).toEqual(["Nominal tidak terbaca atau perlu diisi manual."]);
  });

  it("attaches validation warnings inside parseChat for future dates and unknown accounts", async () => {
    const deps: ParseChatDeps = {
      client: {
        models: {
          generateContent: vi.fn().mockResolvedValue({
            text: JSON.stringify({
              transactions: [
                {
                  amount: "0",
                  type: "expense",
                  dateText: "besok",
                  note: "tes",
                  categoryName: "Makan",
                  accountName: "Bank Tidak Ada",
                },
              ],
              warnings: [],
            }),
          }),
        },
      } as unknown as ParseChatDeps["client"],
    };

    const result = await parseChat(
      "besok makan 0 pakai Bank Tidak Ada",
      {
        now,
        accounts: [{ id: "a1", name: "Tunai", type: "cash" }],
        categories: [{ id: "c1", name: "Makan" }],
      },
      deps
    );

    const warnings = result.drafts[0]?.warnings ?? [];
    expect(warnings).toContain("Nominal 0 atau negatif, periksa kembali.");
    expect(warnings).toContain("Tanggal transaksi berada di masa depan.");
    expect(warnings).toContain('Sumber dana "Bank Tidak Ada" tidak ditemukan.');
  });
});
