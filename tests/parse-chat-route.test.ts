import { resolve } from "node:path";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as dbModule from "@/db";
import * as sessionModule from "@/lib/auth/session";
import { registerUser } from "@/lib/auth/service";
import * as parseChatModule from "@/lib/parsing/chat";
import { listTransactions } from "@/lib/queries/transactions";
import { POST as parseChatPost } from "@/app/api/parse/chat/route";

describe("POST /api/parse/chat", () => {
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
      email: "chat@example.com",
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

  it("returns 401 when unauthenticated and 400 for empty text", async () => {
    vi.spyOn(sessionModule, "getSessionUserIdFromCookies").mockResolvedValue(
      null
    );
    const unauth = await parseChatPost(
      new Request("http://localhost/api/parse/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: "makan 20rb" }),
      })
    );
    expect(unauth.status).toBe(401);

    vi.spyOn(sessionModule, "getSessionUserIdFromCookies").mockResolvedValue(
      userId
    );
    const emptyRes = await parseChatPost(
      new Request("http://localhost/api/parse/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: "   " }),
      })
    );
    expect(emptyRes.status).toBe(400);
  });

  it("returns drafts without saving transactions to the database", async () => {
    vi.spyOn(sessionModule, "getSessionUserIdFromCookies").mockResolvedValue(
      userId
    );
    vi.spyOn(parseChatModule, "parseChat").mockResolvedValue({
      drafts: [
        {
          amount: 35000,
          type: "expense",
          occurredAt: "2026-11-29T05:00:00.000Z",
          merchant: null,
          note: "makan siang",
          categoryId: "cat-1",
          categoryName: "Makan",
          accountId: "acc-1",
          accountName: "GoPay",
          source: "chat",
          warnings: [],
        },
      ],
      warnings: [],
      promptVersion: "parse-v1",
      usage: { inputTokens: 100, outputTokens: 40 },
      latencyMs: 250,
    });

    const res = await parseChatPost(
      new Request("http://localhost/api/parse/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: "makan siang 35rb pakai gopay" }),
      })
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      drafts: Array<{ amount: number }>;
    };
    expect(body.drafts).toHaveLength(1);
    expect(body.drafts[0]?.amount).toBe(35000);

    // Pastikan belum ada transaksi tersimpan sebelum konfirmasi pengguna
    expect(await listTransactions(db, userId)).toHaveLength(0);
  });
});
