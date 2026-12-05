import { resolve } from "node:path";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as dbModule from "@/db";
import * as askModule from "@/lib/ai/ask";
import { GeminiServiceError } from "@/lib/ai/errors";
import { ASK_PROMPT_VERSION } from "@/lib/ai/prompts";
import * as sessionModule from "@/lib/auth/session";
import { registerUser } from "@/lib/auth/service";
import {
  listAccounts,
  listCategories,
} from "@/lib/queries/accounts-categories";
import { createTransaction } from "@/lib/queries/transactions";
import { POST as askPost } from "@/app/api/ask/route";

describe("askAboutData function calling & POST /api/ask", () => {
  const cleanups: Array<() => void> = [];
  let db: dbModule.AppDatabase;
  let userAId: string;
  let userBId: string;

  beforeEach(async () => {
    const conn = dbModule.createDb(":memory:");
    migrate(conn.db, {
      migrationsFolder: resolve(process.cwd(), "src/db/migrations"),
    });
    cleanups.push(() => conn.sqlite.close());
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

    const accsA = await listAccounts(db, userAId);
    const catsA = await listCategories(db, userAId);
    const gopay = accsA.find((a) => a.name === "GoPay")!;
    const makan = catsA.find((c) => c.name === "Makan")!;

    await createTransaction(db, userAId, {
      amount: 35000,
      type: "expense",
      occurredAt: "2026-12-01T12:00",
      merchant: "Warteg",
      categoryId: makan.id,
      accountId: gopay.id,
      source: "chat",
    });
    await createTransaction(db, userAId, {
      amount: 45000,
      type: "expense",
      occurredAt: "2026-12-02T12:00",
      merchant: "Padang",
      categoryId: makan.id,
      accountId: gopay.id,
      source: "chat",
    });

    // User B data must never appear in User A's function call results
    await createTransaction(db, userBId, {
      amount: 500000,
      type: "expense",
      occurredAt: "2026-12-02T12:00",
      merchant: "User B Secret",
      source: "manual",
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    while (cleanups.length > 0) {
      cleanups.pop()?.();
    }
  });

  it("executes sum_by_category with session userId and returns grounded answer", async () => {
    const generateContent = vi
      .fn()
      .mockResolvedValueOnce({
        functionCalls: [
          {
            name: "sum_by_category",
            args: { month: "2026-12", categoryName: "Makan" },
          },
        ],
        usageMetadata: { promptTokenCount: 150, candidatesTokenCount: 25 },
      })
      .mockResolvedValueOnce({
        text: "Total pengeluaran kategori Makan pada Desember 2026 adalah Rp 80.000.",
        usageMetadata: { promptTokenCount: 210, candidatesTokenCount: 20 },
      });

    const result = await askModule.askAboutData(
      db,
      userAId,
      "Berapa pengeluaran makan bulan ini?",
      {
        now: new Date("2026-12-05T05:00:00.000Z"),
        client: {
          models: { generateContent },
        } as unknown as askModule.AskAboutDataDeps["client"],
      }
    );

    expect(result.promptVersion).toBe(ASK_PROMPT_VERSION);
    expect(result.toolCalls).toHaveLength(1);
    expect(result.toolCalls[0]?.name).toBe("sum_by_category");
    expect(result.toolCalls[0]?.result).toMatchObject({
      month: "2026-12",
      totalExpense: 80000,
      categories: [
        expect.objectContaining({ categoryName: "Makan", total: 80000 }),
      ],
    });
    expect(result.answer).toContain("Rp 80.000");
    expect(result.usage).toEqual({ inputTokens: 360, outputTokens: 45 });
  });

  it("handles POST /api/ask validation, auth, and Gemini rate limit", async () => {
    vi.spyOn(sessionModule, "getSessionUserIdFromCookies").mockResolvedValue(
      null
    );
    expect(
      (
        await askPost(
          new Request("http://localhost/api/ask", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ question: "tes" }),
          })
        )
      ).status
    ).toBe(401);

    vi.spyOn(sessionModule, "getSessionUserIdFromCookies").mockResolvedValue(
      userAId
    );
    expect(
      (
        await askPost(
          new Request("http://localhost/api/ask", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ question: "   " }),
          })
        )
      ).status
    ).toBe(400);

    vi.spyOn(askModule, "askAboutData").mockRejectedValue(
      new GeminiServiceError("RATE_LIMIT", 429, "Rate limit")
    );
    const rateRes = await askPost(
      new Request("http://localhost/api/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: "berapa pengeluaran bulan ini?" }),
      })
    );
    expect(rateRes.status).toBe(429);
  });
});
