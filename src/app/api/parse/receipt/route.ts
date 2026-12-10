import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { GeminiServiceError } from "@/lib/ai/errors";
import { requireApiUserId } from "@/lib/http";
import {
  listAccounts,
  listCategories,
} from "@/lib/queries/accounts-categories";
import { createExtractionRun } from "@/lib/queries/extraction-runs";
import {
  checkGeminiRateLimit,
  createRateLimitResponse,
} from "@/lib/rate-limit";
import { extractReceipt } from "@/lib/receipt/extract";
import {
  MAX_RECEIPT_IMAGE_BYTES,
  ReceiptImageError,
  validateAndPreprocessReceiptImage,
} from "@/lib/receipt/image";

export async function POST(request: Request) {
  const auth = await requireApiUserId();
  if (auth.error) return auth.error;

  const rl = checkGeminiRateLimit(auth.userId, "parse-receipt");
  if (!rl.allowed) {
    return createRateLimitResponse(rl, { allowManual: true });
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json(
      { error: "Request harus berupa multipart/form-data." },
      { status: 400 }
    );
  }

  const file = formData.get("file");
  if (!(file instanceof Blob)) {
    return NextResponse.json(
      { error: "File gambar struk wajib diunggah." },
      { status: 400 }
    );
  }

  if (file.size > MAX_RECEIPT_IMAGE_BYTES) {
    return NextResponse.json(
      { error: "Ukuran gambar melebihi batas maksimal 5 MB." },
      { status: 413 }
    );
  }

  const rawBuffer = Buffer.from(await file.arrayBuffer());

  let preprocessed;
  try {
    preprocessed = await validateAndPreprocessReceiptImage(rawBuffer);
  } catch (err) {
    if (err instanceof ReceiptImageError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json(
      { error: "Gagal memproses file gambar struk." },
      { status: 400 }
    );
  }

  const db = getDb();
  const [accounts, categories] = await Promise.all([
    listAccounts(db, auth.userId),
    listCategories(db, auth.userId),
  ]);

  try {
    const result = await extractReceipt(
      {
        buffer: preprocessed.buffer,
        mimeType: preprocessed.mimeType,
      },
      { accounts, categories, strategy: "A" }
    );

    const extractionRunId = await createExtractionRun(db, auth.userId, {
      kind: "receipt",
      strategy: result.draft.strategy,
      promptVersion: result.promptVersion,
      inputTokens: result.usage.inputTokens,
      outputTokens: result.usage.outputTokens,
      latencyMs: result.latencyMs,
      warnings: result.draft.warnings,
    });

    return NextResponse.json(
      { ...result, extractionRunId },
      { status: 200 }
    );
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
          "Gagal membaca struk dengan AI. Silakan coba lagi atau isi transaksi secara manual.",
        code: "UNAVAILABLE",
        allowManual: true,
      },
      { status: 503 }
    );
  }
}
