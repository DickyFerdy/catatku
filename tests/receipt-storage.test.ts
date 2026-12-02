import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as dbModule from "@/db";
import { receipts, transactions } from "@/db/schema";
import * as sessionModule from "@/lib/auth/session";
import { registerUser } from "@/lib/auth/service";
import { GET as getReceiptImageRoute } from "@/app/api/receipts/[id]/image/route";
import { POST as createTransactionPost } from "@/app/api/transactions/route";
import { DELETE as deleteTransactionRoute } from "@/app/api/transactions/[id]/route";

describe("optional receipt image storage & cleanup on delete", () => {
  const cleanups: Array<() => Promise<void> | void> = [];
  const originalDataDir = process.env.DATA_DIR;
  let tempDataDir: string;
  let db: dbModule.AppDatabase;
  let userAId: string;
  let userBId: string;

  beforeEach(async () => {
    tempDataDir = await mkdtemp(join(tmpdir(), "catatku-receipts-"));
    process.env.DATA_DIR = tempDataDir;

    const conn = dbModule.createDb(":memory:");
    migrate(conn.db, {
      migrationsFolder: resolve(process.cwd(), "src/db/migrations"),
    });
    cleanups.push(async () => {
      conn.sqlite.close();
      await rm(tempDataDir, { recursive: true, force: true });
    });
    db = conn.db;
    vi.spyOn(dbModule, "getDb").mockReturnValue(db);

    const regA = await registerUser(db, {
      email: "a@example.com",
      password: "password123",
    });
    const regB = await registerUser(db, {
      email: "b@example.com",
      password: "password123",
    });
    if (!regA.ok || !regB.ok) throw new Error("Failed to seed users");
    userAId = regA.user.id;
    userBId = regB.user.id;
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    if (originalDataDir === undefined) {
      delete process.env.DATA_DIR;
    } else {
      process.env.DATA_DIR = originalDataDir;
    }
    while (cleanups.length > 0) {
      await cleanups.pop()?.();
    }
  });

  it("discards receipt image by default when saving via JSON", async () => {
    vi.spyOn(sessionModule, "getSessionUserIdFromCookies").mockResolvedValue(
      userAId
    );

    const res = await createTransactionPost(
      new Request("http://localhost/api/transactions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          amount: 15000,
          type: "expense",
          occurredAt: "2026-12-02T05:00:00.000Z",
          source: "receipt",
          receiptItems: [{ name: "Kopi", qty: 1, price: 15000 }],
        }),
      })
    );
    expect(res.status).toBe(201);

    const [receiptRow] = await db.select().from(receipts);
    expect(receiptRow?.imagePath).toBeNull();
  });

  it("saves image when opted in, isolates access, and deletes file when transaction is deleted", async () => {
    vi.spyOn(sessionModule, "getSessionUserIdFromCookies").mockResolvedValue(
      userAId
    );

    const jpegBuf = await sharp({
      create: { width: 60, height: 60, channels: 3, background: "#ffffff" },
    })
      .jpeg()
      .toBuffer();

    const formData = new FormData();
    formData.append(
      "payload",
      JSON.stringify({
        amount: 25000,
        type: "expense",
        occurredAt: "2026-12-02T05:00:00.000Z",
        source: "receipt",
        receiptItems: [{ name: "Nasi Goreng", qty: 1, price: 25000 }],
      })
    );
    formData.append(
      "file",
      new File([new Uint8Array(jpegBuf)], "struk.jpg", { type: "image/jpeg" })
    );

    const createRes = await createTransactionPost(
      new Request("http://localhost/api/transactions", {
        method: "POST",
        body: formData,
      })
    );
    expect(createRes.status).toBe(201);
    const createdBody = (await createRes.json()) as {
      transaction: { id: string };
    };

    const [txRow] = await db
      .select()
      .from(transactions)
      .where(eq(transactions.id, createdBody.transaction.id));
    expect(txRow?.receiptId).toBeTruthy();

    const [receiptRow] = await db
      .select()
      .from(receipts)
      .where(eq(receipts.id, txRow!.receiptId!));
    expect(receiptRow?.imagePath).toBeTruthy();

    const savedFilePath = join(tempDataDir, "receipts", receiptRow!.imagePath!);
    expect(existsSync(savedFilePath)).toBe(true);

    // Owner can fetch image
    const okImg = await getReceiptImageRoute(
      new Request(`http://localhost/api/receipts/${receiptRow!.id}/image`),
      { params: Promise.resolve({ id: receiptRow!.id }) }
    );
    expect(okImg.status).toBe(200);
    expect(okImg.headers.get("content-type")).toBe("image/jpeg");

    // User B cannot fetch User A's receipt image
    vi.spyOn(sessionModule, "getSessionUserIdFromCookies").mockResolvedValue(
      userBId
    );
    const forbiddenImg = await getReceiptImageRoute(
      new Request(`http://localhost/api/receipts/${receiptRow!.id}/image`),
      { params: Promise.resolve({ id: receiptRow!.id }) }
    );
    expect(forbiddenImg.status).toBe(404);

    // Deleting transaction deletes both DB receipt row and image file on disk
    vi.spyOn(sessionModule, "getSessionUserIdFromCookies").mockResolvedValue(
      userAId
    );
    const delRes = await deleteTransactionRoute(
      new Request(
        `http://localhost/api/transactions/${createdBody.transaction.id}`,
        { method: "DELETE" }
      ),
      { params: Promise.resolve({ id: createdBody.transaction.id }) }
    );
    expect(delRes.status).toBe(200);
    expect(existsSync(savedFilePath)).toBe(false);
    expect(await db.select().from(receipts)).toHaveLength(0);
  });
});
