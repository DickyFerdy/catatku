import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { currentJakartaMonth } from "@/lib/date";
import { requireApiUserId } from "@/lib/http";
import {
  getMonthlySummaryWithComparison,
  monthSchema,
} from "@/lib/queries/summary";

export async function GET(request: Request) {
  const auth = await requireApiUserId();
  if (auth.error) return auth.error;

  const { searchParams } = new URL(request.url);
  const rawMonth = searchParams.get("month") ?? currentJakartaMonth();

  const parsed = monthSchema.safeParse(rawMonth);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Format bulan tidak valid" },
      { status: 400 }
    );
  }

  const summary = await getMonthlySummaryWithComparison(
    getDb(),
    auth.userId,
    parsed.data
  );
  return NextResponse.json(
    { summary },
    { status: 200, headers: { "Cache-Control": "private, no-store" } }
  );
}
