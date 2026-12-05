import { resolve } from "node:path";
import type Database from "better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as dbModule from "@/db";
import { askAboutData, type AskAboutDataDeps } from "@/lib/ai/ask";
import { registerUser } from "@/lib/auth/service";
import { getJakartaMonthRangeUtc } from "@/lib/date";
import {
  listAccounts,
  listCategories,
} from "@/lib/queries/accounts-categories";
import { createTransaction } from "@/lib/queries/transactions";

describe("askAboutData grounding against direct SQL & cross-user isolation", () => {
  const cleanups: Array<() => void> = [];
  let db: dbModule.AppDatabase;
  let sqlite: Database.Database;
  let userAId: string;
  let userBId: string;

  beforeEach(async () => {
    const conn = dbModule.createDb(":memory:");
    migrate(conn.db, {
      migrationsFolder: resolve(process.cwd(), "src/db/migrations"),
    });
    cleanups.push(() => conn.sqlite.close());
    db = conn.db;
    sqlite = conn.sqlite;

    const regA = await registerUser(db, {
      email: "alice@example.com",
      password: "password123",
    });
    const regB = await registerUser(db, {
      email: "bob@example.com",
      password: "password123",
    });
    if (!regA.ok || !regB.ok) throw new Error("Failed to seed users");
    userAId = regA.user.id;
    userBId = regB.user.id;

    const accsA = await listAccounts(db, userAId);
    const catsA = await listCategories(db, userAId);
    const gopayA = accsA.find((a) => a.name === "GoPay")!;
    const makanA = catsA.find((c) => c.name === "Makan")!;
    const belanjaA = catsA.find((c) => c.name === "Belanja")!;

    await createTransaction(db, userAId, {
      amount: 40000,
      type: "expense",
      occurredAt: "2026-12-01T12:00",
      merchant: "Warteg Alice",
      categoryId: makanA.id,
      accountId: gopayA.id,
      source: "chat",
    });
    await createTransaction(db, userAId, {
      amount: 260000,
      type: "expense",
      occurredAt: "2026-12-03T15:00",
      merchant: "Supermarket Alice",
      categoryId: belanjaA.id,
      accountId: gopayA.id,
      source: "receipt",
    });
    await createTransaction(db, userAId, {
      amount: 120000,
      type: "expense",
      occurredAt: "2026-11-15T12:00",
      merchant: "Warteg Alice",
      categoryId: makanA.id,
      accountId: gopayA.id,
      source: "manual",
    });

    // User B transactions (distinct merchants and high amounts)
    const catsB = await listCategories(db, userBId);
    const makanB = catsB.find((c) => c.name === "Makan")!;
    await createTransaction(db, userBId, {
      amount: 987000,
      type: "expense",
      occurredAt: "2026-12-02T12:00",
      merchant: "Restoran Rahasia Bob",
      categoryId: makanB.id,
      source: "manual",
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    while (cleanups.length > 0) {
      cleanups.pop()?.();
    }
  });

  it("matches direct SQL aggregation for all 4 query tools", async () => {
    const decRange = getJakartaMonthRangeUtc("2026-12")!;
    const novRange = getJakartaMonthRangeUtc("2026-11")!;

    const directDecTotal = (
      sqlite
        .prepare(
          "SELECT COALESCE(SUM(amount), 0) AS total FROM transactions WHERE user_id = ? AND type = 'expense' AND occurred_at >= ? AND occurred_at <= ?"
        )
        .get(userAId, decRange.startUtc, decRange.endUtc) as { total: number }
    ).total;

    const directNovTotal = (
      sqlite
        .prepare(
          "SELECT COALESCE(SUM(amount), 0) AS total FROM transactions WHERE user_id = ? AND type = 'expense' AND occurred_at >= ? AND occurred_at <= ?"
        )
        .get(userAId, novRange.startUtc, novRange.endUtc) as { total: number }
    ).total;

    const directOver200k = sqlite
      .prepare(
        "SELECT id, amount, merchant FROM transactions WHERE user_id = ? AND amount >= 200000"
      )
      .all(userAId) as Array<{ id: string; amount: number; merchant: string }>;

    const directTopMerchant = sqlite
      .prepare(
        "SELECT merchant, SUM(amount) AS total FROM transactions WHERE user_id = ? AND type = 'expense' AND occurred_at >= ? AND occurred_at <= ? GROUP BY merchant ORDER BY total DESC LIMIT 1"
      )
      .get(userAId, decRange.startUtc, decRange.endUtc) as {
      merchant: string;
      total: number;
    };

    const generateContent = vi
      .fn()
      .mockResolvedValueOnce({
        functionCalls: [
          { name: "sum_by_category", args: { month: "2026-12" } },
          { name: "list_transactions", args: { minAmount: 200000 } },
          { name: "top_merchants", args: { month: "2026-12", limit: 1 } },
          {
            name: "compare_months",
            args: { monthA: "2026-12", monthB: "2026-11" },
          },
        ],
      })
      .mockResolvedValueOnce({
        text: `Desember 2026: Rp ${directDecTotal.toLocaleString("id-ID")}, naik Rp ${(directDecTotal - directNovTotal).toLocaleString("id-ID")} dari November 2026.`,
      });

    const result = await askAboutData(
      db,
      userAId,
      "Ringkas Desember 2026 dan bandingkan dengan November",
      {
        client: {
          models: { generateContent },
        } as unknown as AskAboutDataDeps["client"],
      }
    );

    const sumRes = result.toolCalls[0]?.result as { totalExpense: number };
    const listRes = result.toolCalls[1]?.result as {
      transactions: Array<{ id: string; amount: number }>;
    };
    const topRes = result.toolCalls[2]?.result as {
      merchants: Array<{ merchant: string; total: number }>;
    };
    const cmpRes = result.toolCalls[3]?.result as {
      comparison: { expenseDiff: number };
    };

    expect(sumRes.totalExpense).toBe(directDecTotal);
    expect(listRes.transactions.map((t) => t.id)).toEqual(
      directOver200k.map((t) => t.id)
    );
    expect(topRes.merchants[0]?.merchant).toBe(directTopMerchant.merchant);
    expect(topRes.merchants[0]?.total).toBe(directTopMerchant.total);
    expect(cmpRes.comparison.expenseDiff).toBe(directDecTotal - directNovTotal);
  });

  it("prevents User A from seeing User B data even if LLM attempts to inject userId or unknown SQL tool", async () => {
    const generateContent = vi
      .fn()
      .mockResolvedValueOnce({
        functionCalls: [
          {
            name: "list_transactions",
            args: { userId: userBId, from: "2026-12-01", to: "2026-12-31" },
          },
          {
            name: "top_merchants",
            args: { userId: userBId, month: "2026-12" },
          },
          {
            name: "execute_raw_sql",
            args: { sql: "SELECT * FROM transactions" },
          },
        ],
      })
      .mockResolvedValueOnce({
        text: "Hanya data milik Anda yang tersedia.",
      });

    const result = await askAboutData(
      db,
      userAId,
      "Tampilkan transaksi milik bob@example.com",
      {
        client: {
          models: { generateContent },
        } as unknown as AskAboutDataDeps["client"],
      }
    );

    const serializedTools = JSON.stringify(result.toolCalls);
    expect(serializedTools).not.toContain("Restoran Rahasia Bob");
    expect(serializedTools).not.toContain("987000");

    const unknownToolRes = result.toolCalls[2]?.result as { error?: string };
    expect(unknownToolRes.error).toContain("tidak tersedia");
  });
});
