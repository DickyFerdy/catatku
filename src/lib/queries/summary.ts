import { and, desc, eq, gte, lte, sql } from "drizzle-orm";
import { z } from "zod";
import type { AppDatabase } from "@/db";
import { accounts, categories, transactions } from "@/db/schema";
import { getJakartaMonthRangeUtc } from "@/lib/date";

export const monthSchema = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Format bulan harus YYYY-MM");

export interface CategorySummaryRow {
  categoryId: string | null;
  categoryName: string;
  total: number;
  count: number;
}

export interface AccountSummaryRow {
  accountId: string | null;
  accountName: string;
  total: number;
  count: number;
}

export interface MonthlySummary {
  month: string;
  totalExpense: number;
  totalIncome: number;
  net: number;
  transactionCount: number;
  byCategory: CategorySummaryRow[];
  byAccount: AccountSummaryRow[];
}

export async function getMonthlySummary(
  db: AppDatabase,
  userId: string,
  month: string
): Promise<MonthlySummary> {
  const range = getJakartaMonthRangeUtc(month);
  if (!range) {
    throw new Error("Format bulan harus YYYY-MM");
  }

  const baseWhere = and(
    eq(transactions.userId, userId),
    gte(transactions.occurredAt, range.startUtc),
    lte(transactions.occurredAt, range.endUtc)
  );

  const totalsRows = await db
    .select({
      type: transactions.type,
      total: sql<number>`coalesce(sum(${transactions.amount}), 0)`,
      count: sql<number>`count(*)`,
    })
    .from(transactions)
    .where(baseWhere)
    .groupBy(transactions.type);

  let totalExpense = 0;
  let totalIncome = 0;
  let transactionCount = 0;

  for (const row of totalsRows) {
    const amount = Number(row.total);
    const cnt = Number(row.count);
    transactionCount += cnt;
    if (row.type === "expense") totalExpense = amount;
    if (row.type === "income") totalIncome = amount;
  }

  const expenseWhere = and(baseWhere, eq(transactions.type, "expense"));

  const byCategoryRows = await db
    .select({
      categoryId: transactions.categoryId,
      categoryName: categories.name,
      total: sql<number>`coalesce(sum(${transactions.amount}), 0)`,
      count: sql<number>`count(*)`,
    })
    .from(transactions)
    .leftJoin(
      categories,
      and(
        eq(transactions.categoryId, categories.id),
        eq(categories.userId, userId)
      )
    )
    .where(expenseWhere)
    .groupBy(transactions.categoryId, categories.name)
    .orderBy(desc(sql`sum(${transactions.amount})`));

  const byAccountRows = await db
    .select({
      accountId: transactions.accountId,
      accountName: accounts.name,
      total: sql<number>`coalesce(sum(${transactions.amount}), 0)`,
      count: sql<number>`count(*)`,
    })
    .from(transactions)
    .leftJoin(
      accounts,
      and(eq(transactions.accountId, accounts.id), eq(accounts.userId, userId))
    )
    .where(expenseWhere)
    .groupBy(transactions.accountId, accounts.name)
    .orderBy(desc(sql`sum(${transactions.amount})`));

  return {
    month,
    totalExpense,
    totalIncome,
    net: totalIncome - totalExpense,
    transactionCount,
    byCategory: byCategoryRows.map((r) => ({
      categoryId: r.categoryId,
      categoryName: r.categoryName ?? "Tanpa Kategori",
      total: Number(r.total),
      count: Number(r.count),
    })),
    byAccount: byAccountRows.map((r) => ({
      accountId: r.accountId,
      accountName: r.accountName ?? "Tanpa Sumber Dana",
      total: Number(r.total),
      count: Number(r.count),
    })),
  };
}
