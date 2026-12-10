import { resolve } from "node:path";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as dbModule from "@/db";
import { users } from "@/db/schema";
import * as askAiModule from "@/lib/ai/ask";
import { createSessionToken, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import * as parseChatModule from "@/lib/parsing/chat";
import {
  createSlidingWindowRateLimiter,
  resetGeminiRateLimits,
} from "@/lib/rate-limit";
import * as extractReceiptModule from "@/lib/receipt/extract";
import { POST as askPost } from "@/app/api/ask/route";
import { POST as parseChatPost } from "@/app/api/parse/chat/route";
import { POST as parseReceiptPost } from "@/app/api/parse/receipt/route";

let sessionCookieValue = "";

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === SESSION_COOKIE_NAME && sessionCookieValue
        ? { value: sessionCookieValue }
        : undefined,
  }),
}));

describe("Gemini endpoint rate limiting", () => {
  const cleanups: Array<() => void> = [];
  const origSecret = process.env.SESSION_SECRET;
  const origLimit = process.env.AI_RATE_LIMIT_MAX;
  const origWindow = process.env.AI_RATE_LIMIT_WINDOW_MS;

  beforeEach(() => {
    process.env.SESSION_SECRET =
      "catatku-test-secret-minimum-16-characters-long";
    resetGeminiRateLimits();
    sessionCookieValue = "";
  });

  afterEach(() => {
    resetGeminiRateLimits();
    process.env.SESSION_SECRET = origSecret;
    process.env.AI_RATE_LIMIT_MAX = origLimit;
    process.env.AI_RATE_LIMIT_WINDOW_MS = origWindow;
    vi.restoreAllMocks();
    while (cleanups.length > 0) {
      cleanups.pop()?.();
    }
  });

  it("enforces sliding window limits, resets after window expires, and isolates keys", () => {
    const limiter = createSlidingWindowRateLimiter({
      limit: 2,
      windowMs: 10_000,
    });

    expect(limiter.check("u1", 1000)).toEqual({
      allowed: true,
      limit: 2,
      remaining: 1,
      retryAfterSeconds: 0,
    });
    expect(limiter.check("u1", 2000)).toEqual({
      allowed: true,
      limit: 2,
      remaining: 0,
      retryAfterSeconds: 0,
    });

    const blocked = limiter.check("u1", 3000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.remaining).toBe(0);
    expect(blocked.retryAfterSeconds).toBe(8);

    // Kunci lain tidak terdampak
    expect(limiter.check("u2", 3000).allowed).toBe(true);

    // Setelah timestamp pertama (1000) keluar dari window 10s (> 11000), request diizinkan lagi
    const afterExpiry = limiter.check("u1", 11_001);
    expect(afterExpiry.allowed).toBe(true);
    expect(afterExpiry.remaining).toBe(0);
  });

  it("rate limits POST /api/parse/chat per user without blocking other users", async () => {
    process.env.AI_RATE_LIMIT_MAX = "2";
    process.env.AI_RATE_LIMIT_WINDOW_MS = "60000";

    const conn = dbModule.createDb(":memory:");
    migrate(conn.db, {
      migrationsFolder: resolve(process.cwd(), "src/db/migrations"),
    });
    cleanups.push(() => conn.sqlite.close());
    vi.spyOn(dbModule, "getDb").mockReturnValue(conn.db);

    await conn.db.insert(users).values([
      {
        id: "user-a",
        email: "user-a@example.com",
        passwordHash: "hash",
        createdAt: new Date().toISOString(),
      },
      {
        id: "user-b",
        email: "user-b@example.com",
        passwordHash: "hash",
        createdAt: new Date().toISOString(),
      },
    ]);

    const parseSpy = vi.spyOn(parseChatModule, "parseChat").mockResolvedValue({
      drafts: [],
      warnings: [],
      promptVersion: "parse-v1",
      usage: { inputTokens: 10, outputTokens: 5 },
      latencyMs: 50,
    });

    const makeReq = () =>
      new Request("http://localhost/api/parse/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: "kopi 25rb" }),
      });

    sessionCookieValue = await createSessionToken("user-a");
    expect((await parseChatPost(makeReq())).status).toBe(200);
    expect((await parseChatPost(makeReq())).status).toBe(200);

    const limitedRes = await parseChatPost(makeReq());
    expect(limitedRes.status).toBe(429);
    expect(limitedRes.headers.get("Retry-After")).toBeTruthy();
    expect(limitedRes.headers.get("X-RateLimit-Limit")).toBe("2");
    const limitedJson = (await limitedRes.json()) as {
      code: string;
      allowManual?: boolean;
    };
    expect(limitedJson.code).toBe("RATE_LIMITED");
    expect(limitedJson.allowManual).toBe(true);

    // Request ke-3 tidak boleh memanggil Gemini
    expect(parseSpy).toHaveBeenCalledTimes(2);

    // User B masih bisa memanggil
    sessionCookieValue = await createSessionToken("user-b");
    expect((await parseChatPost(makeReq())).status).toBe(200);
    expect(parseSpy).toHaveBeenCalledTimes(3);
  });

  it("rate limits POST /api/parse/receipt with 429 and allowManual=true", async () => {
    process.env.AI_RATE_LIMIT_MAX = "1";
    process.env.AI_RATE_LIMIT_WINDOW_MS = "60000";

    const conn = dbModule.createDb(":memory:");
    migrate(conn.db, {
      migrationsFolder: resolve(process.cwd(), "src/db/migrations"),
    });
    cleanups.push(() => conn.sqlite.close());
    vi.spyOn(dbModule, "getDb").mockReturnValue(conn.db);

    await conn.db.insert(users).values({
      id: "user-receipt",
      email: "user-receipt@example.com",
      passwordHash: "hash",
      createdAt: new Date().toISOString(),
    });

    const extractSpy = vi
      .spyOn(extractReceiptModule, "extractReceipt")
      .mockResolvedValue({
        draft: {
          merchant: "Minimarket",
          occurredAt: "2026-11-12T05:00:00.000Z",
          items: [],
          discount: 0,
          tax: 0,
          serviceFee: 0,
          total: 25000,
          categoryId: null,
          categoryName: null,
          accountId: null,
          accountName: null,
          strategy: "A",
          warnings: [],
        },
        promptVersion: "receipt-v1",
        usage: { inputTokens: 100, outputTokens: 30 },
        latencyMs: 100,
      });

    const imgBuf = await sharp({
      create: {
        width: 40,
        height: 40,
        channels: 3,
        background: { r: 255, g: 255, b: 255 },
      },
    })
      .jpeg()
      .toBuffer();

    const makeReq = () => {
      const fd = new FormData();
      fd.append(
        "file",
        new Blob([new Uint8Array(imgBuf)], { type: "image/jpeg" }),
        "struk.jpg"
      );
      return new Request("http://localhost/api/parse/receipt", {
        method: "POST",
        body: fd,
      });
    };

    sessionCookieValue = await createSessionToken("user-receipt");
    expect((await parseReceiptPost(makeReq())).status).toBe(200);

    const res2 = await parseReceiptPost(makeReq());
    expect(res2.status).toBe(429);
    const json2 = (await res2.json()) as {
      code: string;
      allowManual?: boolean;
    };
    expect(json2.code).toBe("RATE_LIMITED");
    expect(json2.allowManual).toBe(true);
    expect(extractSpy).toHaveBeenCalledTimes(1);
  });

  it("rate limits POST /api/ask with 429 and Retry-After header", async () => {
    process.env.AI_RATE_LIMIT_MAX = "1";
    process.env.AI_RATE_LIMIT_WINDOW_MS = "60000";

    const conn = dbModule.createDb(":memory:");
    migrate(conn.db, {
      migrationsFolder: resolve(process.cwd(), "src/db/migrations"),
    });
    cleanups.push(() => conn.sqlite.close());
    vi.spyOn(dbModule, "getDb").mockReturnValue(conn.db);

    const askSpy = vi
      .spyOn(askAiModule, "askAboutData")
      .mockResolvedValue({
        answer: "Total Rp 100.000",
        toolCalls: [],
        promptVersion: "ask-v1",
        usage: { inputTokens: 50, outputTokens: 20 },
        latencyMs: 80,
      });

    const makeReq = () =>
      new Request("http://localhost/api/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: "Berapa pengeluaran bulan ini?" }),
      });

    sessionCookieValue = await createSessionToken("user-ask");
    expect((await askPost(makeReq())).status).toBe(200);

    const res2 = await askPost(makeReq());
    expect(res2.status).toBe(429);
    expect(res2.headers.get("Retry-After")).toBeTruthy();
    const json2 = (await res2.json()) as { code: string };
    expect(json2.code).toBe("RATE_LIMITED");
    expect(askSpy).toHaveBeenCalledTimes(1);
  });
});
