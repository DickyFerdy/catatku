import { resolve } from "node:path";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as dbModule from "@/db";
import { registerUser } from "@/lib/auth/service";
import {
  listAccounts,
  listCategories,
} from "@/lib/queries/accounts-categories";
import {
  compareMonthsTool,
  listTransactionsTool,
  sumByCategoryTool,
  topMerchantsTool,
} from "@/lib/queries/ask-tools";
import { createTransaction } from "@/lib/queries/transactions";

describe("parameterized ask query tools", () => {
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
    const belanja = catsA.find((c) => c.name === "Belanja")!;

    await createTransaction(db, userAId, {
      amount: 35000,
      type: "expense",
      occurredAt: "2026-12-01T12:00",
      merchant: "Warteg Bahari",
      categoryId: makan.id,
      accountId: gopay.id,
      source: "chat",
    });
    await createTransaction(db, userAId, {
      amount: 250000,
      type: "expense",
      occurredAt: "2026-12-02T14:00",
      merchant: "Superindo",
      categoryId: belanja.id,
      accountId: gopay.id,
      source: "receipt",
    });
    await createTransaction(db, userAId, {
      amount: 45000,
      type: "expense",
      occurredAt: "2026-12-03T12:00",
      merchant: "Warteg Bahari",
      categoryId: makan.id,
      accountId: gopay.id,
      source: "chat",
    });
    await createTransaction(db, userAId, {
      amount: 100000,
      type: "expense",
      occurredAt: "2026-11-15T12:00",
      merchant: "Warteg Bahari",
      categoryId: makan.id,
      accountId: gopay.id,
      source: "manual",
    });

    // User B data (must never leak to User A)
    await createTransaction(db, userBId, {
      amount: 999000,
      type: "expense",
      occurredAt: "2026-12-02T12:00",
      merchant: "Toko Rahasia B",
      source: "manual",
    });
  });

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()?.();
    }
  });

  it("sumByCategoryTool aggregates monthly spending and filters by categoryName", async () => {
    const all = await sumByCategoryTool(db, userAId, { month: "2026-12" });
    expect(all.totalExpense).toBe(330000);
    expect(all.categories).toHaveLength(2);

    const onlyMakan = await sumByCategoryTool(db, userAId, {
      month: "2026-12",
      categoryName: "makan",
    });
    expect(onlyMakan.categories).toHaveLength(1);
    expect(onlyMakan.categories[0]?.total).toBe(80000);
  });

  it("listTransactionsTool filters by minAmount, categoryName, and isolates userId", async () => {
    const over200k = await listTransactionsTool(db, userAId, {
      minAmount: 200000,
    });
    expect(over200k.count).toBe(1);
    expect(over200k.transactions[0]?.merchant).toBe("Superindo");

    const makanOnly = await listTransactionsTool(db, userAId, {
      from: "2026-12-01",
      to: "2026-12-31",
      categoryName: "Makan",
    });
    expect(makanOnly.count).toBe(2);
  });

  it("topMerchantsTool ranks merchants by total spend within month", async () => {
    const top = await topMerchantsTool(db, userAId, {
      month: "2026-12",
      limit: 5,
    });
    expect(top.merchants).toEqual([
      { merchant: "Superindo", total: 250000, count: 1 },
      { merchant: "Warteg Bahari", total: 80000, count: 2 },
    ]);
  });

  it("compareMonthsTool compares two months accurately and validates args", async () => {
    const cmp = await compareMonthsTool(db, userAId, {
      monthA: "2026-12",
      monthB: "2026-11",
    });
    expect(cmp.current.totalExpense).toBe(330000);
    expect(cmp.previous.totalExpense).toBe(100000);
    expect(cmp.comparison.expenseDiff).toBe(230000);
    expect(cmp.comparison.expenseDiffPct).toBe(230);

    await expect(
      sumByCategoryTool(db, userAId, { month: "2026-99" })
    ).rejects.toThrow();
  });
});
