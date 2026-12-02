import { resolve } from "node:path";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as dbModule from "@/db";
import { extractionRuns } from "@/db/schema";
import { GeminiServiceError } from "@/lib/ai/errors";
import * as sessionModule from "@/lib/auth/session";
import { registerUser } from "@/lib/auth/service";
import { listTransactions } from "@/lib/queries/transactions";
import * as extractModule from "@/lib/receipt/extract";
import { POST as parseReceiptPost } from "@/app/api/parse/receipt/route";

describe("POST /api/parse/receipt", () => {
  const cleanups: Array<() => void> = [];
  let db: dbModule.AppDatabase;
  let userId: string;

  beforeEach(async () => {
    const conn = dbModule.createDb(":memory:");
    migrate(conn.db, {
      migrationsFolder: resolve(process.cwd(), "src/db/migrations"),
    });
    cleanups.push(() => conn.sqlite.close());
    db = conn.db;
    vi.spyOn(dbModule, "getDb").mockReturnValue(db);

    const reg = await registerUser(db, {
      email: "receipt@example.com",
      password: "password123",
    });
    if (!reg.ok) throw new Error("Failed to seed user");
    userId = reg.user.id;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    while (cleanups.length > 0) {
      cleanups.pop()?.();
    }
  });

  function makeMultipartRequest(file?: File): Request {
    const formData = new FormData();
    if (file) formData.append("file", file);
    return new Request("http://localhost/api/parse/receipt", {
      method: "POST",
      body: formData,
    });
  }

  it("returns 401 without session and 400 for missing or spoofed file", async () => {
    vi.spyOn(sessionModule, "getSessionUserIdFromCookies").mockResolvedValue(
      null
    );
    const unauth = await parseReceiptPost(makeMultipartRequest());
    expect(unauth.status).toBe(401);

    vi.spyOn(sessionModule, "getSessionUserIdFromCookies").mockResolvedValue(
      userId
    );
    const noFile = await parseReceiptPost(makeMultipartRequest());
    expect(noFile.status).toBe(400);

    const fakeFile = new File(["not an image"], "struk.jpg", {
      type: "image/jpeg",
    });
    const spoofed = await parseReceiptPost(makeMultipartRequest(fakeFile));
    expect(spoofed.status).toBe(400);
  });

  it("returns receipt draft and records extraction_runs without saving transaction", async () => {
    vi.spyOn(sessionModule, "getSessionUserIdFromCookies").mockResolvedValue(
      userId
    );
    vi.spyOn(extractModule, "extractReceipt").mockResolvedValue({
      draft: {
        merchant: "Alfamart",
        occurredAt: "2026-12-02T05:00:00.000Z",
        items: [
          { name: "Air Mineral", qty: 1, unitPrice: 4000, subtotal: 4000 },
        ],
        discount: 0,
        tax: 0,
        serviceFee: 0,
        total: 4000,
        categoryId: null,
        categoryName: null,
        accountId: null,
        accountName: null,
        strategy: "A",
        warnings: [],
      },
      promptVersion: "receipt-v1",
      usage: { inputTokens: 300, outputTokens: 80 },
      latencyMs: 520,
    });

    const jpegBuf = await sharp({
      create: { width: 80, height: 80, channels: 3, background: "#ffffff" },
    })
      .jpeg()
      .toBuffer();
    const file = new File([new Uint8Array(jpegBuf)], "struk.jpg", {
      type: "image/jpeg",
    });

    const res = await parseReceiptPost(makeMultipartRequest(file));
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      draft: { merchant: string; total: number };
      extractionRunId: string;
    };
    expect(body.draft.merchant).toBe("Alfamart");
    expect(body.draft.total).toBe(4000);
    expect(body.extractionRunId).toBeTruthy();

    expect(await db.select().from(extractionRuns)).toHaveLength(1);
    expect(await listTransactions(db, userId)).toHaveLength(0);
  });

  it("returns 429 with allowManual=true on Gemini rate limit", async () => {
    vi.spyOn(sessionModule, "getSessionUserIdFromCookies").mockResolvedValue(
      userId
    );
    vi.spyOn(extractModule, "extractReceipt").mockRejectedValue(
      new GeminiServiceError("RATE_LIMIT", 429, "Rate limit")
    );

    const pngBuf = await sharp({
      create: { width: 80, height: 80, channels: 3, background: "#ffffff" },
    })
      .png()
      .toBuffer();
    const file = new File([new Uint8Array(pngBuf)], "struk.png", {
      type: "image/png",
    });

    const res = await parseReceiptPost(makeMultipartRequest(file));
    expect(res.status).toBe(429);
    const body = (await res.json()) as { allowManual: boolean };
    expect(body.allowManual).toBe(true);
  });
});
