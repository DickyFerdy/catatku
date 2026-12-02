import { describe, expect, it, vi } from "vitest";
import { RECEIPT_PROMPT_VERSION } from "@/lib/ai/prompts";
import { extractReceipt, type ExtractReceiptDeps } from "@/lib/receipt/extract";

const SAMPLE_IMAGE = {
  buffer: Buffer.from("fake-jpeg-bytes"),
  mimeType: "image/jpeg" as const,
};

const SAMPLE_CTX = {
  now: new Date("2026-12-02T05:00:00.000Z"),
  accounts: [
    { id: "acc-bca", name: "BCA", type: "bank" },
    { id: "acc-cash", name: "Tunai", type: "cash" },
  ],
  categories: [
    { id: "cat-belanja", name: "Belanja" },
    { id: "cat-makan", name: "Makan" },
  ],
};

function mockMultimodalResponse(
  payload: unknown,
  textOverride?: string
): ExtractReceiptDeps {
  return {
    client: {
      models: {
        generateContent: vi.fn().mockResolvedValue({
          text: textOverride ?? JSON.stringify(payload),
          usageMetadata: {
            promptTokenCount: 450,
            candidatesTokenCount: 95,
          },
        }),
      },
    } as unknown as ExtractReceiptDeps["client"],
  };
}

describe("extractReceipt (Strategy A - Gemini multimodal)", () => {
  it("extracts merchant, Indonesian date, items, discount/tax, and total", async () => {
    const deps = mockMultimodalResponse({
      merchant: "Alfamart Kemang",
      dateText: "27/11/2026",
      items: [
        { name: "Indomie Goreng", qty: 2, unitPrice: 3500, subtotal: 7000 },
        { name: "Teh Botol", qty: 1, unitPrice: 5000, subtotal: 5000 },
      ],
      discount: 1000,
      tax: 1100,
      serviceFee: 0,
      total: 12100,
      categoryName: "belanja",
      accountName: "bca",
      warnings: [],
    });

    const result = await extractReceipt(SAMPLE_IMAGE, SAMPLE_CTX, deps);

    expect(result.promptVersion).toBe(RECEIPT_PROMPT_VERSION);
    expect(result.usage).toEqual({ inputTokens: 450, outputTokens: 95 });
    expect(result.draft).toMatchObject({
      merchant: "Alfamart Kemang",
      occurredAt: "2026-11-27T05:00:00.000Z",
      discount: 1000,
      tax: 1100,
      serviceFee: 0,
      total: 12100,
      categoryId: "cat-belanja",
      accountId: "acc-bca",
      strategy: "A",
      warnings: [],
    });
    expect(result.draft.items).toHaveLength(2);
  });

  it("throws INVALID_RESPONSE when Gemini output is invalid JSON or schema", async () => {
    await expect(
      extractReceipt(
        SAMPLE_IMAGE,
        SAMPLE_CTX,
        mockMultimodalResponse(null, "not json")
      )
    ).rejects.toMatchObject({ code: "INVALID_RESPONSE", status: 502 });

    await expect(
      extractReceipt(
        SAMPLE_IMAGE,
        SAMPLE_CTX,
        mockMultimodalResponse({ items: "wrong" })
      )
    ).rejects.toMatchObject({ code: "INVALID_RESPONSE", status: 502 });
  });

  it("maps rate limit errors to GeminiServiceError 429", async () => {
    const deps: ExtractReceiptDeps = {
      client: {
        models: {
          generateContent: vi
            .fn()
            .mockRejectedValue({ status: 429, message: "RESOURCE_EXHAUSTED" }),
        },
      } as unknown as ExtractReceiptDeps["client"],
    };

    await expect(
      extractReceipt(SAMPLE_IMAGE, SAMPLE_CTX, deps)
    ).rejects.toMatchObject({ code: "RATE_LIMIT", status: 429 });
  });
});
