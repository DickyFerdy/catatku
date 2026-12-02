import { resolve } from "node:path";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as dbModule from "@/db";
import * as sessionModule from "@/lib/auth/session";
import { registerUser } from "@/lib/auth/service";
import {
  listAccounts,
  listCategories,
} from "@/lib/queries/accounts-categories";
import { createTransaction } from "@/lib/queries/transactions";
import { GET as summaryGet } from "@/app/api/summary/route";

describe("GET /api/summary (monthly aggregation)", () => {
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
  });

  afterEach(() => {
    vi.restoreAllMocks();
    while (cleanups.length > 0) {
      cleanups.pop()?.();
    }
  });

  it("returns 401 without session and 400 for invalid month", async () => {
    vi.spyOn(sessionModule, "getSessionUserIdFromCookies").mockResolvedValue(
      null
    );
    expect(
      (await summaryGet(new Request("http://localhost/api/summary"))).status
    ).toBe(401);

    vi.spyOn(sessionModule, "getSessionUserIdFromCookies").mockResolvedValue(
      userAId
    );
    expect(
      (
        await summaryGet(
          new Request("http://localhost/api/summary?month=2026-13")
        )
      ).status
    ).toBe(400);
  });

  it("computes totals, category & account breakdowns in Asia/Jakarta and isolates users", async () => {
    const accsA = await listAccounts(db, userAId);
    const catsA = await listCategories(db, userAId);
    const gopay = accsA.find((a) => a.name === "GoPay")!;
    const tunai = accsA.find((a) => a.name === "Tunai")!;
    const makan = catsA.find((c) => c.name === "Makan")!;
    const transport = catsA.find((c) => c.name === "Transport")!;
    const gaji = catsA.find((c) => c.name === "Gaji")!;

    // 2026-12-01 01:00 WIB = 2026-11-30 18:00 UTC -> masuk 2026-12!
    await createTransaction(db, userAId, {
      amount: 50000,
      type: "expense",
      occurredAt: "2026-12-01T01:00",
      categoryId: makan.id,
      accountId: gopay.id,
      source: "manual",
    });

    await createTransaction(db, userAId, {
      amount: 20000,
      type: "expense",
      occurredAt: "2026-12-10T12:00",
      categoryId: transport.id,
      accountId: tunai.id,
      source: "manual",
    });

    await createTransaction(db, userAId, {
      amount: 15000,
      type: "expense",
      occurredAt: "2026-12-15T12:00",
      categoryId: null,
      accountId: null,
      source: "manual",
    });

    await createTransaction(db, userAId, {
      amount: 5000000,
      type: "income",
      occurredAt: "2026-12-01T09:00",
      categoryId: gaji.id,
      accountId: gopay.id,
      source: "manual",
    });

    // Transaksi bulan sebelumnya (tidak ikut 2026-12)
    await createTransaction(db, userAId, {
      amount: 99000,
      type: "expense",
      occurredAt: "2026-11-30T23:00",
      categoryId: makan.id,
      accountId: gopay.id,
      source: "manual",
    });

    // Transaksi User B (tidak boleh ikut User A)
    await createTransaction(db, userBId, {
      amount: 777000,
      type: "expense",
      occurredAt: "2026-12-05T12:00",
      source: "manual",
    });

    vi.spyOn(sessionModule, "getSessionUserIdFromCookies").mockResolvedValue(
      userAId
    );
    const res = await summaryGet(
      new Request("http://localhost/api/summary?month=2026-12")
    );
    expect(res.status).toBe(200);
    const { summary } = (await res.json()) as {
      summary: {
        month: string;
        totalExpense: number;
        totalIncome: number;
        net: number;
        transactionCount: number;
        byCategory: Array<{ categoryName: string; total: number }>;
        byAccount: Array<{ accountName: string; total: number }>;
      };
    };

    expect(summary.month).toBe("2026-12");
    expect(summary.totalExpense).toBe(85000);
    expect(summary.totalIncome).toBe(5000000);
    expect(summary.net).toBe(4915000);
    expect(summary.transactionCount).toBe(4);
    expect(summary.byCategory).toEqual([
      { categoryId: makan.id, categoryName: "Makan", total: 50000, count: 1 },
      {
        categoryId: transport.id,
        categoryName: "Transport",
        total: 20000,
        count: 1,
      },
      {
        categoryId: null,
        categoryName: "Tanpa Kategori",
        total: 15000,
        count: 1,
      },
    ]);
    expect(summary.byAccount).toEqual([
      { accountId: gopay.id, accountName: "GoPay", total: 50000, count: 1 },
      { accountId: tunai.id, accountName: "Tunai", total: 20000, count: 1 },
      {
        accountId: null,
        accountName: "Tanpa Sumber Dana",
        total: 15000,
        count: 1,
      },
    ]);
  });
});
