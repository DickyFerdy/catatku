import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { receipts } from "@/db/schema";
import { requireApiUserId } from "@/lib/http";
import { readReceiptImage } from "@/lib/receipt/storage";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(_request: Request, context: RouteContext) {
  const auth = await requireApiUserId();
  if (auth.error) return auth.error;

  const { id } = await context.params;
  const [receipt] = await getDb()
    .select({ imagePath: receipts.imagePath })
    .from(receipts)
    .where(and(eq(receipts.id, id), eq(receipts.userId, auth.userId)))
    .limit(1);

  if (!receipt?.imagePath) {
    return NextResponse.json(
      { error: "Gambar struk tidak ditemukan" },
      { status: 404 }
    );
  }

  const image = await readReceiptImage(receipt.imagePath);
  if (!image) {
    return NextResponse.json(
      { error: "Gambar struk tidak ditemukan" },
      { status: 404 }
    );
  }

  return new NextResponse(new Uint8Array(image.buffer), {
    status: 200,
    headers: {
      "Content-Type": image.mimeType,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    },
  });
}
