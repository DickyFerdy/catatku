import type { GoogleGenAI } from "@google/genai";
import { DEFAULT_GEMINI_MODEL, getGeminiClient } from "@/lib/ai/client";
import {
  DEFAULT_GEMINI_TIMEOUT_MS,
  GeminiServiceError,
  mapGeminiError,
  withTimeout,
} from "@/lib/ai/errors";
import {
  buildReceiptPrompt,
  RECEIPT_PROMPT_VERSION,
} from "@/lib/ai/prompts";
import { normalizeIndonesianAmount } from "@/lib/parsing/amount";
import { resolveRelativeJakartaDate } from "@/lib/parsing/date";
import type { AllowedImageMimeType } from "@/lib/receipt/image";
import { runReceiptOcr, type OcrResult } from "@/lib/receipt/ocr";
import {
  receiptDraftSchema,
  receiptLlmSchema,
  receiptResponseSchema,
  type ReceiptDraft,
  type ReceiptLlmOutput,
} from "@/lib/receipt/schemas";
import { validateReceiptDraft } from "@/lib/receipt/validate";

export interface ReceiptImageInput {
  buffer: Buffer;
  mimeType: AllowedImageMimeType;
}

export interface ReceiptContext {
  now?: Date;
  accounts: ReadonlyArray<{ id: string; name: string; type: string }>;
  categories: ReadonlyArray<{ id: string; name: string }>;
  strategy?: "A" | "B";
}

export interface ExtractReceiptResult {
  draft: ReceiptDraft;
  promptVersion: string;
  usage: {
    inputTokens: number | null;
    outputTokens: number | null;
  };
  latencyMs: number;
}

export interface ExtractReceiptDeps {
  client?: Pick<GoogleGenAI, "models">;
  model?: string;
  timeoutMs?: number;
  ocrFn?: (buffer: Buffer) => Promise<OcrResult>;
}

export type ReceiptExtractor = (
  image: ReceiptImageInput,
  ctx: ReceiptContext,
  deps?: ExtractReceiptDeps
) => Promise<ExtractReceiptResult>;

function findByNameInsensitive<T extends { id: string; name: string }>(
  items: ReadonlyArray<T>,
  name: string | null | undefined
): T | null {
  if (!name) return null;
  const target = name.trim().toLowerCase();
  if (!target) return null;
  return items.find((item) => item.name.trim().toLowerCase() === target) ?? null;
}

function normalizeReceiptOutput(
  llm: ReceiptLlmOutput,
  ctx: ReceiptContext,
  strategy: "A" | "B"
): ReceiptDraft {
  const now = ctx.now ?? new Date();
  const warnings = [...llm.warnings];

  const resolvedDate = resolveRelativeJakartaDate(llm.dateText, now);
  if (!llm.dateText) {
    warnings.push("Tanggal struk tidak terbaca, menggunakan waktu sekarang.");
  } else if (!resolvedDate.resolved) {
    warnings.push(
      `Tanggal struk "${llm.dateText}" tidak dikenali, menggunakan waktu sekarang.`
    );
  }

  const items = llm.items.map((item) => {
    const unitPrice = normalizeIndonesianAmount(item.unitPrice);
    const subtotal = normalizeIndonesianAmount(item.subtotal);
    return {
      name: item.name,
      qty: item.qty,
      unitPrice,
      subtotal:
        subtotal ??
        (unitPrice !== null ? Math.round(unitPrice * item.qty) : null),
    };
  });

  const total = normalizeIndonesianAmount(llm.total);
  if (total === null) {
    warnings.push("Total struk tidak terbaca atau perlu diisi manual.");
  }

  const matchedCategory = findByNameInsensitive(
    ctx.categories,
    llm.categoryName
  );
  const matchedAccount = findByNameInsensitive(ctx.accounts, llm.accountName);

  const draft = receiptDraftSchema.parse({
    merchant: llm.merchant ?? null,
    occurredAt: resolvedDate.utcIso,
    items,
    discount: normalizeIndonesianAmount(llm.discount) ?? 0,
    tax: normalizeIndonesianAmount(llm.tax) ?? 0,
    serviceFee: normalizeIndonesianAmount(llm.serviceFee) ?? 0,
    total,
    categoryId: matchedCategory?.id ?? null,
    categoryName: matchedCategory?.name ?? null,
    accountId: matchedAccount?.id ?? null,
    accountName: matchedAccount?.name ?? null,
    strategy,
    warnings: Array.from(new Set(warnings)),
  });

  const validated = validateReceiptDraft(draft, now);
  return {
    ...draft,
    warnings: validated.warnings,
  };
}

function parseReceiptLlmResponse(
  rawText: string | undefined
): ReceiptLlmOutput {
  if (!rawText) {
    throw new GeminiServiceError(
      "INVALID_RESPONSE",
      502,
      "AI mengembalikan respons kosong saat membaca struk."
    );
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawText);
  } catch {
    throw new GeminiServiceError(
      "INVALID_RESPONSE",
      502,
      "Output AI untuk struk bukan JSON yang valid."
    );
  }

  const llmResult = receiptLlmSchema.safeParse(parsedJson);
  if (!llmResult.success) {
    throw new GeminiServiceError(
      "INVALID_RESPONSE",
      502,
      "Output AI tidak sesuai skema struk."
    );
  }

  return llmResult.data;
}

/**
 * Strategi A: mengirim gambar struk langsung ke Gemini (multimodal)
 * dengan structured output sesuai receiptResponseSchema.
 */
export const extractReceiptStrategyA: ReceiptExtractor = async (
  image,
  ctx,
  deps = {}
) => {
  const model = deps.model ?? DEFAULT_GEMINI_MODEL;
  const timeoutMs = deps.timeoutMs ?? DEFAULT_GEMINI_TIMEOUT_MS;

  let client: Pick<GoogleGenAI, "models">;
  try {
    client = deps.client ?? getGeminiClient();
  } catch (err) {
    throw mapGeminiError(err);
  }

  const systemInstruction = buildReceiptPrompt({
    accounts: ctx.accounts,
    categories: ctx.categories,
  });

  const startedAt = Date.now();
  let response;
  try {
    response = await withTimeout(
      client.models.generateContent({
        model,
        contents: [
          {
            role: "user",
            parts: [
              {
                inlineData: {
                  data: image.buffer.toString("base64"),
                  mimeType: image.mimeType,
                },
              },
              {
                text: "Ekstrak data dari foto struk belanja ini ke dalam format JSON.",
              },
            ],
          },
        ],
        config: {
          systemInstruction,
          responseMimeType: "application/json",
          responseSchema: receiptResponseSchema,
          temperature: 0.1,
        },
      }),
      timeoutMs
    );
  } catch (err) {
    throw mapGeminiError(err);
  }
  const latencyMs = Date.now() - startedAt;

  const llmData = parseReceiptLlmResponse(response.text);

  return {
    draft: normalizeReceiptOutput(llmData, ctx, "A"),
    promptVersion: RECEIPT_PROMPT_VERSION,
    usage: {
      inputTokens: response.usageMetadata?.promptTokenCount ?? null,
      outputTokens: response.usageMetadata?.candidatesTokenCount ?? null,
    },
    latencyMs,
  };
};

/**
 * Strategi B: menjalankan OCR lokal (tesseract.js) pada gambar struk,
 * lalu mengirim teks mentah hasil OCR ke Gemini (text-only) dengan structured output.
 */
export const extractReceiptStrategyB: ReceiptExtractor = async (
  image,
  ctx,
  deps = {}
) => {
  const model = deps.model ?? DEFAULT_GEMINI_MODEL;
  const timeoutMs = deps.timeoutMs ?? DEFAULT_GEMINI_TIMEOUT_MS;

  let client: Pick<GoogleGenAI, "models">;
  try {
    client = deps.client ?? getGeminiClient();
  } catch (err) {
    throw mapGeminiError(err);
  }

  const startedAt = Date.now();
  const ocr = await (deps.ocrFn ?? runReceiptOcr)(image.buffer);
  if (!ocr.text.trim()) {
    throw new GeminiServiceError(
      "INVALID_RESPONSE",
      502,
      "Teks tidak terbaca dari gambar struk (OCR kosong)."
    );
  }

  const systemInstruction = buildReceiptPrompt({
    accounts: ctx.accounts,
    categories: ctx.categories,
  });

  let response;
  try {
    response = await withTimeout(
      client.models.generateContent({
        model,
        contents: [
          {
            role: "user",
            parts: [
              {
                text: [
                  "Berikut teks mentah hasil OCR dari struk belanja Indonesia. Ekstrak datanya ke dalam format JSON sesuai aturan.",
                  "",
                  "--- TEKS OCR ---",
                  ocr.text,
                ].join("\n"),
              },
            ],
          },
        ],
        config: {
          systemInstruction,
          responseMimeType: "application/json",
          responseSchema: receiptResponseSchema,
          temperature: 0.1,
        },
      }),
      timeoutMs
    );
  } catch (err) {
    throw mapGeminiError(err);
  }
  const latencyMs = Date.now() - startedAt;

  const llmData = parseReceiptLlmResponse(response.text);
  const draft = normalizeReceiptOutput(llmData, ctx, "B");
  const warnings =
    ocr.confidence < 50
      ? Array.from(
          new Set([
            ...draft.warnings,
            "Kualitas pembacaan OCR rendah; periksa kembali hasil ekstraksi.",
          ])
        )
      : draft.warnings;

  return {
    draft: {
      ...draft,
      warnings,
    },
    promptVersion: RECEIPT_PROMPT_VERSION,
    usage: {
      inputTokens: response.usageMetadata?.promptTokenCount ?? null,
      outputTokens: response.usageMetadata?.candidatesTokenCount ?? null,
    },
    latencyMs,
  };
};

/**
 * Antarmuka utama ekstraksi struk. Default menggunakan Strategi A (Gemini multimodal).
 */
export async function extractReceipt(
  image: ReceiptImageInput,
  ctx: ReceiptContext,
  deps: ExtractReceiptDeps = {}
): Promise<ExtractReceiptResult> {
  const strategy = ctx.strategy ?? "A";
  if (strategy === "B") {
    return extractReceiptStrategyB(image, ctx, deps);
  }
  return extractReceiptStrategyA(image, ctx, deps);
}
