import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { askAboutData } from "@/lib/ai/ask";
import { GeminiServiceError } from "@/lib/ai/errors";
import { parseJsonBody, requireApiUserId } from "@/lib/http";
import {
  checkGeminiRateLimit,
  createRateLimitResponse,
} from "@/lib/rate-limit";

const askRequestSchema = z.object({
  question: z
    .string()
    .trim()
    .min(1, "Pertanyaan wajib diisi")
    .max(500, "Pertanyaan maksimal 500 karakter"),
});

export async function POST(request: Request) {
  const auth = await requireApiUserId();
  if (auth.error) return auth.error;

  const rl = checkGeminiRateLimit(auth.userId, "ask");
  if (!rl.allowed) {
    return createRateLimitResponse(rl);
  }

  const body = await parseJsonBody(request);
  if (body.error) return body.error;

  const parsed = askRequestSchema.safeParse(body.data);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Pertanyaan tidak valid" },
      { status: 400 }
    );
  }

  try {
    const result = await askAboutData(
      getDb(),
      auth.userId,
      parsed.data.question
    );
    return NextResponse.json(result, { status: 200 });
  } catch (err) {
    if (err instanceof GeminiServiceError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.status }
      );
    }
    return NextResponse.json(
      {
        error: "Gagal memproses pertanyaan. Silakan coba lagi sebentar.",
        code: "UNAVAILABLE",
      },
      { status: 503 }
    );
  }
}
