import { resolve } from "node:path";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as dbModule from "@/db";
import { GeminiServiceError, mapGeminiError } from "@/lib/ai/errors";
import * as sessionModule from "@/lib/auth/session";
import { registerUser } from "@/lib/auth/service";
import * as parseChatModule from "@/lib/parsing/chat";
import { POST as parseChatPost } from "@/app/api/parse/chat/route";

describe("Gemini error handling (rate limit, timeout, config)", () => {
  it("maps 429, timeout, and API key errors to safe GeminiServiceError", () => {
    const rateLimitErr = mapGeminiError({ status: 429, message: "RESOURCE_EXHAUSTED" });
    expect(rateLimitErr).toBeInstanceOf(GeminiServiceError);
    expect(rateLimitErr.code).toBe("RATE_LIMIT");
    expect(rateLimitErr.status).toBe(429);

    const timeoutErr = mapGeminiError(new Error("Request timed out"));
    expect(timeoutErr.code).toBe("TIMEOUT");
    expect(timeoutErr.status).toBe(504);

    const configErr = mapGeminiError(
      new Error("GEMINI_API_KEY belum diatur")
    );
    expect(configErr.code).toBe("CONFIG");
    expect(configErr.status).toBe(503);
  });

  it("enforces timeoutMs in parseChat", async () => {
    const neverResolves = new Promise<never>(() => {});
    const deps: parseChatModule.ParseChatDeps = {
      timeoutMs: 20,
      client: {
        models: {
          generateContent: vi.fn().mockReturnValue(neverResolves),
        },
      } as unknown as parseChatModule.ParseChatDeps["client"],
    };

    await expect(
      parseChatModule.parseChat(
        "makan siang 35rb",
        { accounts: [], categories: [] },
        deps
      )
    ).rejects.toMatchObject({
      code: "TIMEOUT",
      status: 504,
    });
  });
});

describe("POST /api/parse/chat error responses with manual fallback", () => {
  const cleanups: Array<() => void> = [];
  let userId: string;

  beforeEach(async () => {
    const conn = dbModule.createDb(":memory:");
    migrate(conn.db, {
      migrationsFolder: resolve(process.cwd(), "src/db/migrations"),
    });
    cleanups.push(() => conn.sqlite.close());
    vi.spyOn(dbModule, "getDb").mockReturnValue(conn.db);

    const reg = await registerUser(conn.db, {
      email: "err@example.com",
      password: "password123",
    });
    if (!reg.ok) throw new Error("Failed to seed user");
    userId = reg.user.id;
    vi.spyOn(sessionModule, "getSessionUserIdFromCookies").mockResolvedValue(
      userId
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    while (cleanups.length > 0) {
      cleanups.pop()?.();
    }
  });

  it("returns 429 with allowManual=true on rate limit", async () => {
    vi.spyOn(parseChatModule, "parseChat").mockRejectedValue(
      new GeminiServiceError(
        "RATE_LIMIT",
        429,
        "Batas pemakaian AI (rate limit) tercapai."
      )
    );

    const res = await parseChatPost(
      new Request("http://localhost/api/parse/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: "kopi 25rb" }),
      })
    );

    expect(res.status).toBe(429);
    const body = (await res.json()) as {
      code: string;
      allowManual: boolean;
      error: string;
    };
    expect(body.code).toBe("RATE_LIMIT");
    expect(body.allowManual).toBe(true);
  });

  it("returns 504 with allowManual=true on timeout", async () => {
    vi.spyOn(parseChatModule, "parseChat").mockRejectedValue(
      new GeminiServiceError(
        "TIMEOUT",
        504,
        "Permintaan ke AI melewati batas waktu."
      )
    );

    const res = await parseChatPost(
      new Request("http://localhost/api/parse/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: "kopi 25rb" }),
      })
    );

    expect(res.status).toBe(504);
    const body = (await res.json()) as {
      code: string;
      allowManual: boolean;
    };
    expect(body.code).toBe("TIMEOUT");
    expect(body.allowManual).toBe(true);
  });
});
