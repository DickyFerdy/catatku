import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { parseJsonBody, requireApiUserId } from "@/lib/http";
import {
  createTransaction,
  createTransactionSchema,
  listTransactions,
  listTransactionsFilterSchema,
} from "@/lib/queries/transactions";
import {
  MAX_RECEIPT_IMAGE_BYTES,
  ReceiptImageError,
} from "@/lib/receipt/image";

export async function GET(request: Request) {
  const auth = await requireApiUserId();
  if (auth.error) return auth.error;

  const { searchParams } = new URL(request.url);
  const rawFilter = {
    from: searchParams.get("from") || undefined,
    to: searchParams.get("to") || undefined,
    categoryId: searchParams.get("categoryId") || undefined,
    accountId: searchParams.get("accountId") || undefined,
  };

  const parsed = listTransactionsFilterSchema.safeParse(rawFilter);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Filter tidak valid" },
      { status: 400 }
    );
  }

  const items = await listTransactions(getDb(), auth.userId, parsed.data);
  return NextResponse.json(
    { transactions: items },
    { status: 200, headers: { "Cache-Control": "private, no-store" } }
  );
}

export async function POST(request: Request) {
  const auth = await requireApiUserId();
  if (auth.error) return auth.error;

  const contentType = request.headers.get("content-type") ?? "";
  let rawBody: unknown;
  let receiptImageBuffer: Buffer | null = null;

  if (contentType.includes("multipart/form-data")) {
    let formData: FormData;
    try {
      formData = await request.formData();
    } catch {
      return NextResponse.json(
        { error: "FormData tidak valid" },
        { status: 400 }
      );
    }

    const payloadRaw = formData.get("payload");
    if (typeof payloadRaw !== "string") {
      return NextResponse.json(
        { error: "Field payload JSON wajib diisi" },
        { status: 400 }
      );
    }

    try {
      rawBody = JSON.parse(payloadRaw);
    } catch {
      return NextResponse.json(
        { error: "Payload JSON tidak valid" },
        { status: 400 }
      );
    }

    const file = formData.get("file");
    if (file instanceof Blob && file.size > 0) {
      if (file.size > MAX_RECEIPT_IMAGE_BYTES) {
        return NextResponse.json(
          { error: "Ukuran gambar melebihi batas maksimal 5 MB." },
          { status: 413 }
        );
      }
      receiptImageBuffer = Buffer.from(await file.arrayBuffer());
    }
  } else {
    const body = await parseJsonBody(request);
    if (body.error) return body.error;
    rawBody = body.data;
  }

  const parsed = createTransactionSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Input tidak valid" },
      { status: 400 }
    );
  }

  try {
    const result = await createTransaction(getDb(), auth.userId, parsed.data, {
      receiptImageBuffer,
    });
    if (!result.ok) {
      return NextResponse.json(
        { error: result.error },
        { status: result.status }
      );
    }
    return NextResponse.json({ transaction: result.transaction }, { status: 201 });
  } catch (err) {
    if (err instanceof ReceiptImageError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json(
      { error: "Gagal menyimpan transaksi." },
      { status: 500 }
    );
  }
}
