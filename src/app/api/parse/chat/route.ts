import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { GeminiServiceError } from "@/lib/ai/errors";
import { parseJsonBody, requireApiUserId } from "@/lib/http";
import { parseChat } from "@/lib/parsing/chat";
import {
  listAccounts,
  listCategories,
} from "@/lib/queries/accounts-categories";
import { createExtractionRun } from "@/lib/queries/extraction-runs";
import {
  checkGeminiRateLimit,
  createRateLimitResponse,
} from "@/lib/rate-limit";

const parseChatRequestSchema = z.object({
  text: z
    .string()
    .trim()
    .min(1, "Kalimat transaksi wajib diisi")
    .max(500, "Kalimat maksimal 500 karakter"),
});

export async function POST(request: Request) {
  const auth = await requireApiUserId();
  if (auth.error) return auth.error;

  const rl = checkGeminiRateLimit(auth.userId, "parse-chat");
  if (!rl.allowed) {
    return createRateLimitResponse(rl, { allowManual: true });
  }

  const body = await parseJsonBody(request);
  if (body.error) return body.error;

  const parsed = parseChatRequestSchema.safeParse(body.data);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Input tidak valid" },
      { status: 400 }
    );
  }

  const db = getDb();
  const [accounts, categories] = await Promise.all([
    listAccounts(db, auth.userId),
    listCategories(db, auth.userId),
  ]);

  try {
    const result = await parseChat(parsed.data.text, {
      accounts,
      categories,
    });

    const allWarnings = [
      ...result.warnings,
      ...result.drafts.flatMap((d) => d.warnings),
    ];

    const extractionRunId = await createExtractionRun(db, auth.userId, {
      kind: "chat",
      strategy: "A",
      promptVersion: result.promptVersion,
      inputTokens: result.usage.inputTokens,
      outputTokens: result.usage.outputTokens,
      latencyMs: result.latencyMs,
      warnings: allWarnings,
    });

    return NextResponse.json({ ...result, extractionRunId }, { status: 200 });
  } catch (err) {
    if (err instanceof GeminiServiceError) {
      return NextResponse.json(
        { error: err.message, code: err.code, allowManual: true },
        { status: err.status }
      );
    }
    return NextResponse.json(
      {
        error:
          "Gagal memproses kalimat dengan AI. Silakan coba lagi atau isi transaksi secara manual.",
        code: "UNAVAILABLE",
        allowManual: true,
      },
      { status: 503 }
    );
  }
}
