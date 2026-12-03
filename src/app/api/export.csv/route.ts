import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { transactionsToCsv } from "@/lib/export/csv";
import { requireApiUserId } from "@/lib/http";
import {
  listTransactions,
  listTransactionsFilterSchema,
} from "@/lib/queries/transactions";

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

  const rows = await listTransactions(getDb(), auth.userId, parsed.data);
  const csv = transactionsToCsv(rows);

  const rangeSuffix =
    parsed.data.from || parsed.data.to
      ? `-${parsed.data.from ?? "awal"}-sd-${parsed.data.to ?? "akhir"}`
      : "";

  return new NextResponse(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="catatku-transaksi${rangeSuffix}.csv"`,
      "Cache-Control": "private, no-store",
    },
  });
}
