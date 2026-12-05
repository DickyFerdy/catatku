import {
  Type,
  type Content,
  type FunctionDeclaration,
  type GoogleGenAI,
} from "@google/genai";
import type { AppDatabase } from "@/db";
import { DEFAULT_GEMINI_MODEL, getGeminiClient } from "@/lib/ai/client";
import {
  DEFAULT_GEMINI_TIMEOUT_MS,
  GeminiServiceError,
  mapGeminiError,
  withTimeout,
} from "@/lib/ai/errors";
import { ASK_PROMPT_VERSION, buildAskPrompt } from "@/lib/ai/prompts";
import { currentJakartaMonth, JAKARTA_TIMEZONE } from "@/lib/date";
import {
  compareMonthsTool,
  listTransactionsTool,
  sumByCategoryTool,
  topMerchantsTool,
} from "@/lib/queries/ask-tools";

const MAX_TOOL_ROUNDS = 5;

export const askFunctionDeclarations: FunctionDeclaration[] = [
  {
    name: "sum_by_category",
    description:
      "Menghitung total pengeluaran dan pemasukan pada satu bulan (YYYY-MM) serta rincian pengeluaran per kategori.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        month: {
          type: Type.STRING,
          description: "Bulan target dalam format YYYY-MM (zona Asia/Jakarta).",
        },
        categoryName: {
          type: Type.STRING,
          description: "Opsional: filter satu nama kategori tertentu.",
        },
      },
      required: ["month"],
    },
  },
  {
    name: "list_transactions",
    description:
      "Menampilkan daftar transaksi pengguna dengan filter rentang tanggal (YYYY-MM-DD), kategori, sumber dana, jenis, atau batas nominal.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        from: {
          type: Type.STRING,
          description: "Tanggal awal inklusif (YYYY-MM-DD, WIB).",
        },
        to: {
          type: Type.STRING,
          description: "Tanggal akhir inklusif (YYYY-MM-DD, WIB).",
        },
        categoryName: {
          type: Type.STRING,
          description: "Nama kategori (opsional).",
        },
        accountName: {
          type: Type.STRING,
          description: "Nama sumber dana (opsional).",
        },
        minAmount: {
          type: Type.INTEGER,
          description: "Nominal minimum dalam rupiah bulat (opsional).",
        },
        maxAmount: {
          type: Type.INTEGER,
          description: "Nominal maksimum dalam rupiah bulat (opsional).",
        },
        type: {
          type: Type.STRING,
          enum: ["expense", "income"],
          description: "Jenis transaksi (opsional).",
        },
        limit: {
          type: Type.INTEGER,
          description: "Jumlah maksimum transaksi (1-50, default 20).",
        },
      },
    },
  },
  {
    name: "top_merchants",
    description:
      "Mengurutkan toko/merchant dengan total pengeluaran terbesar pada satu bulan atau rentang tanggal.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        month: {
          type: Type.STRING,
          description: "Bulan target YYYY-MM (opsional).",
        },
        from: {
          type: Type.STRING,
          description: "Tanggal awal YYYY-MM-DD (opsional jika month tidak diisi).",
        },
        to: {
          type: Type.STRING,
          description: "Tanggal akhir YYYY-MM-DD (opsional jika month tidak diisi).",
        },
        limit: {
          type: Type.INTEGER,
          description: "Jumlah merchant teratas (1-20, default 5).",
        },
      },
    },
  },
  {
    name: "compare_months",
    description:
      "Membandingkan total pengeluaran dan pemasukan antara dua bulan (monthA vs monthB).",
    parameters: {
      type: Type.OBJECT,
      properties: {
        monthA: {
          type: Type.STRING,
          description: "Bulan pertama (biasanya bulan yang ditanyakan), format YYYY-MM.",
        },
        monthB: {
          type: Type.STRING,
          description: "Bulan pembanding (biasanya bulan sebelumnya), format YYYY-MM.",
        },
      },
      required: ["monthA", "monthB"],
    },
  },
];

export interface ExecutedToolCall {
  name: string;
  args: Record<string, unknown>;
  result: unknown;
}

export interface AskAboutDataResult {
  answer: string;
  toolCalls: ExecutedToolCall[];
  promptVersion: string;
  usage: {
    inputTokens: number;
    outputTokens: number;
  };
  latencyMs: number;
}

export interface AskAboutDataDeps {
  client?: Pick<GoogleGenAI, "models">;
  model?: string;
  timeoutMs?: number;
  now?: Date;
}

function formatNowJakarta(date: Date): string {
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: JAKARTA_TIMEZONE,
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

async function executeAskTool(
  db: AppDatabase,
  userId: string,
  name: string,
  args: Record<string, unknown>
): Promise<Record<string, unknown>> {
  try {
    switch (name) {
      case "sum_by_category":
        return await sumByCategoryTool(db, userId, args);
      case "list_transactions":
        return await listTransactionsTool(db, userId, args);
      case "top_merchants":
        return await topMerchantsTool(db, userId, args);
      case "compare_months":
        return await compareMonthsTool(db, userId, args);
      default:
        return { error: `Fungsi "${name}" tidak tersedia.` };
    }
  } catch (err) {
    return {
      error: err instanceof Error ? err.message : "Argumen fungsi tidak valid.",
    };
  }
}

/**
 * Menjawab pertanyaan pengguna tentang data keuangannya lewat Gemini function calling.
 * `userId` selalu disuntikkan dari sesi server ke fungsi query terparameter.
 */
export async function askAboutData(
  db: AppDatabase,
  userId: string,
  question: string,
  deps: AskAboutDataDeps = {}
): Promise<AskAboutDataResult> {
  const trimmed = question.trim();
  if (!trimmed) {
    throw new Error("Pertanyaan tidak boleh kosong.");
  }

  const now = deps.now ?? new Date();
  const model = deps.model ?? DEFAULT_GEMINI_MODEL;
  const timeoutMs = deps.timeoutMs ?? DEFAULT_GEMINI_TIMEOUT_MS;

  let client: Pick<GoogleGenAI, "models">;
  try {
    client = deps.client ?? getGeminiClient();
  } catch (err) {
    throw mapGeminiError(err);
  }

  const systemInstruction = buildAskPrompt({
    nowJakartaIso: formatNowJakarta(now),
    currentMonth: currentJakartaMonth(now),
    timezone: JAKARTA_TIMEZONE,
  });

  const contents: Content[] = [{ role: "user", parts: [{ text: trimmed }] }];
  const toolCalls: ExecutedToolCall[] = [];
  let inputTokens = 0;
  let outputTokens = 0;
  const startedAt = Date.now();

  for (let round = 0; round < MAX_TOOL_ROUNDS; round += 1) {
    let response;
    try {
      response = await withTimeout(
        client.models.generateContent({
          model,
          contents,
          config: {
            systemInstruction,
            tools: [{ functionDeclarations: askFunctionDeclarations }],
            temperature: 0.1,
          },
        }),
        timeoutMs
      );
    } catch (err) {
      throw mapGeminiError(err);
    }

    inputTokens += response.usageMetadata?.promptTokenCount ?? 0;
    outputTokens += response.usageMetadata?.candidatesTokenCount ?? 0;

    const calls = response.functionCalls ?? [];
    if (calls.length === 0) {
      const answer = response.text?.trim();
      if (!answer) {
        throw new GeminiServiceError(
          "INVALID_RESPONSE",
          502,
          "AI tidak memberikan jawaban. Silakan coba lagi."
        );
      }

      return {
        answer,
        toolCalls,
        promptVersion: ASK_PROMPT_VERSION,
        usage: { inputTokens, outputTokens },
        latencyMs: Date.now() - startedAt,
      };
    }

    const modelContent: Content = response.candidates?.[0]?.content ?? {
      role: "model",
      parts: calls.map((call) => ({ functionCall: call })),
    };
    contents.push(modelContent);

    const responseParts = [];
    for (const call of calls) {
      const toolName = call.name ?? "";
      const toolArgs = (call.args ?? {}) as Record<string, unknown>;
      const result = await executeAskTool(db, userId, toolName, toolArgs);
      toolCalls.push({ name: toolName, args: toolArgs, result });
      responseParts.push({
        functionResponse: {
          name: toolName,
          response: result,
        },
      });
    }

    contents.push({
      role: "user",
      parts: responseParts,
    });
  }

  throw new GeminiServiceError(
    "INVALID_RESPONSE",
    502,
    "Asisten membutuhkan terlalu banyak langkah untuk menjawab. Coba perjelas pertanyaan Anda."
  );
}
