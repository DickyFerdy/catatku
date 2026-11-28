import { describe, expect, it, vi } from "vitest";
import { PARSE_PROMPT_VERSION } from "@/lib/ai/prompts";
import { parseChat, type ParseChatDeps } from "@/lib/parsing/chat";

const SAMPLE_CTX = {
  now: new Date("2026-11-28T05:00:00.000Z"), // 12:00 WIB
  accounts: [
    { id: "acc-cash", name: "Tunai", type: "cash" },
    { id: "acc-gopay", name: "GoPay", type: "ewallet" },
  ],
  categories: [
    { id: "cat-makan", name: "Makan" },
    { id: "cat-transport", name: "Transport" },
  ],
};

function mockGeminiResponse(payload: unknown, textOverride?: string): ParseChatDeps {
  return {
    client: {
      models: {
        generateContent: vi.fn().mockResolvedValue({
          text: textOverride ?? JSON.stringify(payload),
          usageMetadata: {
            promptTokenCount: 120,
            candidatesTokenCount: 45,
          },
        }),
      },
    } as unknown as ParseChatDeps["client"],
  };
}

describe("parseChat with structured output (parse-v1)", () => {
  it("parses a single Indonesian chat transaction into a normalized draft", async () => {
    const deps = mockGeminiResponse({
      transactions: [
        {
          amount: "35rb",
          type: "expense",
          dateText: "2026-11-28",
          merchant: null,
          note: "makan siang",
          categoryName: "makan",
          accountName: "gopay",
        },
      ],
      warnings: [],
    });

    const result = await parseChat(
      "makan siang 35rb pakai gopay",
      SAMPLE_CTX,
      deps
    );

    expect(result.promptVersion).toBe(PARSE_PROMPT_VERSION);
    expect(result.usage).toEqual({ inputTokens: 120, outputTokens: 45 });
    expect(result.drafts).toHaveLength(1);
    expect(result.drafts[0]).toMatchObject({
      amount: 35000,
      type: "expense",
      note: "makan siang",
      categoryId: "cat-makan",
      categoryName: "Makan",
      accountId: "acc-gopay",
      accountName: "GoPay",
      source: "chat",
      warnings: [],
    });
  });

  it("parses multiple transactions from a single message", async () => {
    const deps = mockGeminiResponse({
      transactions: [
        {
          amount: "25rb",
          type: "expense",
          note: "kopi",
          categoryName: "Makan",
          accountName: null,
        },
        {
          amount: "3rb",
          type: "expense",
          note: "parkir",
          categoryName: "Transport",
          accountName: "Tunai",
        },
      ],
      warnings: [],
    });

    const result = await parseChat(
      "kopi 25rb sama parkir 3rb tunai",
      SAMPLE_CTX,
      deps
    );

    expect(result.drafts).toHaveLength(2);
    expect(result.drafts[0]?.amount).toBe(25000);
    expect(result.drafts[1]?.amount).toBe(3000);
    expect(result.drafts[1]?.accountId).toBe("acc-cash");
  });

  it("returns empty drafts with warning for non-transaction messages", async () => {
    const deps = mockGeminiResponse({
      transactions: [],
      warnings: ["Kalimat tidak mengandung transaksi keuangan."],
    });

    const result = await parseChat("halo apa kabar?", SAMPLE_CTX, deps);
    expect(result.drafts).toHaveLength(0);
    expect(result.warnings).toEqual([
      "Kalimat tidak mengandung transaksi keuangan.",
    ]);
  });

  it("throws when Gemini returns invalid JSON or schema-violating payload", async () => {
    await expect(
      parseChat(
        "tes",
        SAMPLE_CTX,
        mockGeminiResponse(null, "bukan json")
      )
    ).rejects.toThrow(/JSON/i);

    await expect(
      parseChat(
        "tes",
        SAMPLE_CTX,
        mockGeminiResponse({ transactions: [{ type: "invalid_type" }] })
      )
    ).rejects.toThrow(/skema/i);
  });
});
