import type { GoogleGenAI } from "@google/genai";
import { DEFAULT_GEMINI_MODEL, getGeminiClient } from "@/lib/ai/client";
import {
  DEFAULT_GEMINI_TIMEOUT_MS,
  GeminiServiceError,
  mapGeminiError,
  withTimeout,
} from "@/lib/ai/errors";
import { buildParseChatPrompt, PARSE_PROMPT_VERSION } from "@/lib/ai/prompts";
import {
  chatParseLlmSchema,
  chatParseResponseSchema,
  transactionDraftSchema,
  type TransactionDraft,
} from "@/lib/ai/schemas";
import { JAKARTA_TIMEZONE } from "@/lib/date";
import { normalizeIndonesianAmount } from "@/lib/parsing/amount";
import { resolveRelativeJakartaDate } from "@/lib/parsing/date";
import { validateTransactionDraft } from "@/lib/parsing/validate-draft";

export interface ParseChatAccount {
  id: string;
  name: string;
  type: string;
}

export interface ParseChatCategory {
  id: string;
  name: string;
}

export interface ParseChatContext {
  now?: Date;
  timezone?: string;
  accounts: ReadonlyArray<ParseChatAccount>;
  categories: ReadonlyArray<ParseChatCategory>;
}

export interface ParseChatResult {
  drafts: TransactionDraft[];
  warnings: string[];
  promptVersion: string;
  usage: {
    inputTokens: number | null;
    outputTokens: number | null;
  };
  latencyMs: number;
}

export interface ParseChatDeps {
  client?: Pick<GoogleGenAI, "models">;
  model?: string;
  timeoutMs?: number;
}

function formatNowJakarta(date: Date, timezone: string): string {
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  })
    .format(date)
    .replace(" ", "T");
}

function findByNameInsensitive<T extends { id: string; name: string }>(
  items: ReadonlyArray<T>,
  name: string | null | undefined
): T | null {
  if (!name) return null;
  const target = name.trim().toLowerCase();
  if (!target) return null;
  return items.find((item) => item.name.trim().toLowerCase() === target) ?? null;
}

/**
 * Mengubah kalimat chat pengguna menjadi satu atau lebih draft transaksi
 * tervalidasi Zod menggunakan Gemini structured output (`parse-v1`).
 */
export async function parseChat(
  text: string,
  ctx: ParseChatContext,
  deps: ParseChatDeps = {}
): Promise<ParseChatResult> {
  const trimmed = text.trim();
  if (!trimmed) {
    throw new Error("Teks transaksi tidak boleh kosong.");
  }

  const now = ctx.now ?? new Date();
  const timezone = ctx.timezone ?? JAKARTA_TIMEZONE;
  const model = deps.model ?? DEFAULT_GEMINI_MODEL;
  const timeoutMs = deps.timeoutMs ?? DEFAULT_GEMINI_TIMEOUT_MS;

  let client: Pick<GoogleGenAI, "models">;
  try {
    client = deps.client ?? getGeminiClient();
  } catch (err) {
    throw mapGeminiError(err);
  }

  const systemInstruction = buildParseChatPrompt({
    nowJakartaIso: formatNowJakarta(now, timezone),
    timezone,
    accounts: ctx.accounts,
    categories: ctx.categories,
  });

  const startedAt = Date.now();
  let response;
  try {
    response = await withTimeout(
      client.models.generateContent({
        model,
        contents: trimmed,
        config: {
          systemInstruction,
          responseMimeType: "application/json",
          responseSchema: chatParseResponseSchema,
          temperature: 0.1,
        },
      }),
      timeoutMs
    );
  } catch (err) {
    throw mapGeminiError(err);
  }
  const latencyMs = Date.now() - startedAt;

  const rawText = response.text;
  if (!rawText) {
    throw new GeminiServiceError(
      "INVALID_RESPONSE",
      502,
      "AI mengembalikan respons kosong. Silakan coba lagi atau isi secara manual."
    );
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawText);
  } catch {
    throw new GeminiServiceError(
      "INVALID_RESPONSE",
      502,
      "Output AI bukan format JSON yang valid. Silakan coba lagi atau isi secara manual."
    );
  }

  const llmResult = chatParseLlmSchema.safeParse(parsedJson);
  if (!llmResult.success) {
    throw new GeminiServiceError(
      "INVALID_RESPONSE",
      502,
      "Output AI tidak sesuai skema draft transaksi. Silakan coba lagi atau isi secara manual."
    );
  }

  const drafts: TransactionDraft[] = llmResult.data.transactions.map((item) => {
    const warnings: string[] = [];
    const amount = normalizeIndonesianAmount(item.amount);
    if (amount === null) {
      warnings.push("Nominal tidak terbaca atau perlu diisi manual.");
    }

    const resolvedDate = resolveRelativeJakartaDate(item.dateText, now);
    if (!resolvedDate.resolved && item.dateText) {
      warnings.push(
        `Tanggal "${item.dateText}" tidak dikenali, menggunakan waktu sekarang.`
      );
    }
    const occurredAt = resolvedDate.utcIso;

    const matchedCategory = findByNameInsensitive(
      ctx.categories,
      item.categoryName
    );
    if (item.categoryName && !matchedCategory) {
      warnings.push(`Kategori "${item.categoryName}" tidak ditemukan.`);
    }

    const matchedAccount = findByNameInsensitive(
      ctx.accounts,
      item.accountName
    );
    if (item.accountName && !matchedAccount) {
      warnings.push(`Sumber dana "${item.accountName}" tidak ditemukan.`);
    }

    const validatedWarnings = validateTransactionDraft(
      { amount, occurredAt, warnings },
      now
    );

    return transactionDraftSchema.parse({
      amount,
      type: item.type,
      occurredAt,
      merchant: item.merchant ?? null,
      note: item.note ?? null,
      categoryId: matchedCategory?.id ?? null,
      categoryName: matchedCategory?.name ?? null,
      accountId: matchedAccount?.id ?? null,
      accountName: matchedAccount?.name ?? null,
      source: "chat",
      warnings: validatedWarnings,
    });
  });

  return {
    drafts,
    warnings: llmResult.data.warnings,
    promptVersion: PARSE_PROMPT_VERSION,
    usage: {
      inputTokens: response.usageMetadata?.promptTokenCount ?? null,
      outputTokens: response.usageMetadata?.candidatesTokenCount ?? null,
    },
    latencyMs,
  };
}
