import { resolve } from "node:path";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as dbModule from "@/db";
import * as sessionModule from "@/lib/auth/session";
import { registerUser } from "@/lib/auth/service";
import { getPreviousMonth } from "@/lib/date";
import { compareMonths } from "@/lib/queries/summary";
import { createTransaction } from "@/lib/queries/transactions";
import { GET as summaryGet } from "@/app/api/summary/route";

describe("month-over-month summary comparison", () => {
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
      email: "cmp@example.com",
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

  it("computes previous month across year boundaries", () => {
    expect(getPreviousMonth("2026-01")).toBe("2025-12");
    expect(getPreviousMonth("2026-12")).toBe("2026-11");
    expect(getPreviousMonth("invalid")).toBeNull();
  });

  it("compares expenses and income with previous month and handles zero baseline", async () => {
    await createTransaction(db, userId, {
      amount: 100000,
      type: "expense",
      occurredAt: "2026-11-10T12:00",
      source: "manual",
    });
    await createTransaction(db, userId, {
      amount: 125000,
      type: "expense",
      occurredAt: "2026-12-10T12:00",
      source: "manual",
    });

    vi.spyOn(sessionModule, "getSessionUserIdFromCookies").mockResolvedValue(
      userId
    );
    const res = await summaryGet(
      new Request("http://localhost/api/summary?month=2026-12")
    );
    expect(res.status).toBe(200);
    const { summary } = (await res.json()) as {
      summary: {
        comparison: {
          previousMonth: string;
          previousExpense: number;
          expenseDiff: number;
          expenseDiffPct: number | null;
        };
      };
    };

    expect(summary.comparison).toMatchObject({
      previousMonth: "2026-11",
      previousExpense: 100000,
      expenseDiff: 25000,
      expenseDiffPct: 25,
    });

    // Zero baseline in 2026-10 -> expenseDiffPct should be null
    const zeroBase = await compareMonths(db, userId, "2026-11", "2026-10");
    expect(zeroBase.comparison.expenseDiff).toBe(100000);
    expect(zeroBase.comparison.expenseDiffPct).toBeNull();
  });
});
