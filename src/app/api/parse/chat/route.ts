import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { parseJsonBody, requireApiUserId } from "@/lib/http";
import { parseChat } from "@/lib/parsing/chat";
import {
  listAccounts,
  listCategories,
} from "@/lib/queries/accounts-categories";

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

  const result = await parseChat(parsed.data.text, {
    accounts,
    categories,
  });

  return NextResponse.json(result, { status: 200 });
}
