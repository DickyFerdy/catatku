import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_GEMINI_MODEL, getGeminiClient } from "@/lib/ai/client";
import {
  transactionDraftLlmSchema,
  transactionDraftResponseSchema,
  transactionDraftSchema,
} from "@/lib/ai/schemas";

describe("AI Gemini client & draft schemas", () => {
  const originalKey = process.env.GEMINI_API_KEY;

  afterEach(() => {
    if (originalKey === undefined) {
      delete process.env.GEMINI_API_KEY;
    } else {
      process.env.GEMINI_API_KEY = originalKey;
    }
  });

  it("throws when GEMINI_API_KEY is missing and creates client when present", () => {
    delete process.env.GEMINI_API_KEY;
    expect(() => getGeminiClient()).toThrow(/GEMINI_API_KEY/);

    process.env.GEMINI_API_KEY = "dummy-test-key";
    const client = getGeminiClient();
    expect(client).toBeDefined();
    expect(DEFAULT_GEMINI_MODEL).toBe("gemini-3.5-flash-lite");
  });

  it("validates raw LLM draft and normalized transaction draft", () => {
    const rawParsed = transactionDraftLlmSchema.safeParse({
      amount: "35rb",
      type: "expense",
      dateText: "hari ini",
      merchant: "Warteg",
      note: "makan siang",
      categoryName: "Makan",
      accountName: "GoPay",
    });
    expect(rawParsed.success).toBe(true);

    const draftParsed = transactionDraftSchema.safeParse({
      amount: 35000,
      type: "expense",
      occurredAt: "2026-11-28T05:00:00.000Z",
      merchant: "Warteg",
      note: "makan siang",
      categoryId: "cat-1",
      categoryName: "Makan",
      accountId: "acc-1",
      accountName: "GoPay",
      source: "chat",
      warnings: [],
    });
    expect(draftParsed.success).toBe(true);

    const badDraft = transactionDraftSchema.safeParse({
      amount: 35000.5,
      type: "expense",
      occurredAt: "2026-11-28T05:00:00.000Z",
      merchant: null,
      note: null,
      categoryId: null,
      categoryName: null,
      accountId: null,
      accountName: null,
      source: "chat",
      warnings: [],
    });
    expect(badDraft.success).toBe(false);

    expect(transactionDraftResponseSchema.required).toEqual([
      "amount",
      "type",
    ]);
  });
});
