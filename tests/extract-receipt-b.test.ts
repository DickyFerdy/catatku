import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";
import { GeminiServiceError } from "@/lib/ai/errors";
import { RECEIPT_PROMPT_VERSION } from "@/lib/ai/prompts";
import { extractReceipt, type ExtractReceiptDeps } from "@/lib/receipt/extract";
import { preprocessImageForOcr } from "@/lib/receipt/ocr";

const ACCOUNTS = [
  { id: "acc-tunai", name: "Tunai", type: "cash" },
  { id: "acc-gopay", name: "GoPay", type: "ewallet" },
];

const CATEGORIES = [
  { id: "cat-makan", name: "Makan" },
  { id: "cat-belanja", name: "Belanja" },
];

async function makeSyntheticJpegBuffer(): Promise<Buffer> {
  return sharp({
    create: {
      width: 120,
      height: 80,
      channels: 3,
      background: { r: 240, g: 240, b: 240 },
    },
  })
    .jpeg()
    .toBuffer();
}

describe("Receipt Strategy B (OCR + Gemini text parse)", () => {
  it("preprocessImageForOcr converts input image to grayscale PNG buffer", async () => {
    const input = await makeSyntheticJpegBuffer();
    const out = await preprocessImageForOcr(input);
    const meta = await sharp(out).metadata();

    expect(meta.format).toBe("png");
    expect(meta.channels).toBe(1);
    expect(meta.width).toBe(120);
    expect(meta.height).toBe(80);
  });

  it("extracts receipt via OCR text-only Gemini call without inlineData", async () => {
    const imageBuffer = await makeSyntheticJpegBuffer();
    const ocrText = [
      "INDOMARET SUDIRMAN",
      "12/11/2026 14:20",
      "AQUA 600ML  2 x 4.000   8.000",
      "ROTI TAWAR  1 x 15.000 15.000",
      "TOTAL                  23.000",
      "GOPAY",
    ].join("\n");

    const ocrFn = vi.fn(async () => ({
      text: ocrText,
      confidence: 88,
      ocrLatencyMs: 120,
    }));

    const generateContent = vi.fn<
      (req: unknown) => Promise<{
        text: string;
        usageMetadata: { promptTokenCount: number; candidatesTokenCount: number };
      }>
    >(async () => ({
      text: JSON.stringify({
        merchant: "Indomaret Sudirman",
        dateText: "12/11/2026",
        items: [
          { name: "Aqua 600ml", qty: 2, unitPrice: 4000, subtotal: 8000 },
          { name: "Roti Tawar", qty: 1, unitPrice: 15000, subtotal: 15000 },
        ],
        discount: 0,
        tax: 0,
        serviceFee: 0,
        total: 23000,
        categoryName: "Belanja",
        accountName: "GoPay",
        warnings: [],
      }),
      usageMetadata: {
        promptTokenCount: 210,
        candidatesTokenCount: 95,
      },
    }));

    const mockClient: NonNullable<ExtractReceiptDeps["client"]> = {
      models: {
        generateContent,
      } as unknown as NonNullable<ExtractReceiptDeps["client"]>["models"],
    };

    const result = await extractReceipt(
      { buffer: imageBuffer, mimeType: "image/jpeg" },
      {
        now: new Date("2026-11-15T05:00:00.000Z"),
        accounts: ACCOUNTS,
        categories: CATEGORIES,
        strategy: "B",
      },
      {
        client: mockClient,
        ocrFn,
      }
    );

    expect(ocrFn).toHaveBeenCalledTimes(1);
    expect(ocrFn).toHaveBeenCalledWith(imageBuffer);
    expect(generateContent).toHaveBeenCalledTimes(1);

    const callArg = generateContent.mock.calls[0]?.[0] as unknown as {
      contents: Array<{
        parts: Array<{ text?: string; inlineData?: unknown }>;
      }>;
    };
    const parts = callArg.contents[0]?.parts ?? [];
    expect(parts.every((p) => p.inlineData === undefined)).toBe(true);
    expect(parts.some((p) => p.text?.includes(ocrText))).toBe(true);

    expect(result.promptVersion).toBe(RECEIPT_PROMPT_VERSION);
    expect(result.draft.strategy).toBe("B");
    expect(result.draft.merchant).toBe("Indomaret Sudirman");
    expect(result.draft.total).toBe(23000);
    expect(result.draft.items).toHaveLength(2);
    expect(result.draft.categoryId).toBe("cat-belanja");
    expect(result.draft.accountId).toBe("acc-gopay");
    expect(result.draft.occurredAt.startsWith("2026-11-12T")).toBe(true);
    expect(result.draft.warnings).toEqual([]);
    expect(result.usage).toEqual({ inputTokens: 210, outputTokens: 95 });
    expect(result.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it("propagates total mismatch validation warning and low OCR confidence warning", async () => {
    const imageBuffer = await makeSyntheticJpegBuffer();
    const ocrFn = vi.fn(async () => ({
      text: "WARUNG KOPI\nTOTAL 50.000",
      confidence: 35,
      ocrLatencyMs: 90,
    }));

    const generateContent = vi.fn<
      (req: unknown) => Promise<{
        text: string;
        usageMetadata: { promptTokenCount: number; candidatesTokenCount: number };
      }>
    >(async () => ({
      text: JSON.stringify({
        merchant: "Warung Kopi",
        dateText: "10/11/2026",
        items: [{ name: "Kopi", qty: 1, unitPrice: 20000, subtotal: 20000 }],
        discount: 0,
        tax: 0,
        serviceFee: 0,
        total: 50000,
        categoryName: "Makan",
        accountName: null,
        warnings: [],
      }),
      usageMetadata: {
        promptTokenCount: 150,
        candidatesTokenCount: 60,
      },
    }));

    const mockClient: NonNullable<ExtractReceiptDeps["client"]> = {
      models: {
        generateContent,
      } as unknown as NonNullable<ExtractReceiptDeps["client"]>["models"],
    };

    const result = await extractReceipt(
      { buffer: imageBuffer, mimeType: "image/jpeg" },
      {
        now: new Date("2026-11-15T05:00:00.000Z"),
        accounts: ACCOUNTS,
        categories: CATEGORIES,
        strategy: "B",
      },
      { client: mockClient, ocrFn }
    );

    expect(result.draft.strategy).toBe("B");
    expect(
      result.draft.warnings.some((w) => w.includes("Kualitas pembacaan OCR rendah"))
    ).toBe(true);
    expect(
      result.draft.warnings.some((w) => w.toLowerCase().includes("selisih"))
    ).toBe(true);
  });

  it("throws GeminiServiceError INVALID_RESPONSE (502) and skips Gemini when OCR text is empty", async () => {
    const imageBuffer = await makeSyntheticJpegBuffer();
    const ocrFn = vi.fn(async () => ({
      text: "   \n  ",
      confidence: 0,
      ocrLatencyMs: 40,
    }));
    const generateContent = vi.fn();

    const mockClient: NonNullable<ExtractReceiptDeps["client"]> = {
      models: {
        generateContent,
      } as unknown as NonNullable<ExtractReceiptDeps["client"]>["models"],
    };

    await expect(
      extractReceipt(
        { buffer: imageBuffer, mimeType: "image/jpeg" },
        {
          accounts: ACCOUNTS,
          categories: CATEGORIES,
          strategy: "B",
        },
        { client: mockClient, ocrFn }
      )
    ).rejects.toMatchObject({
      name: "GeminiServiceError",
      code: "INVALID_RESPONSE",
      status: 502,
    } satisfies Partial<GeminiServiceError>);

    expect(generateContent).not.toHaveBeenCalled();
  });
});
