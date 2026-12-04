import { and, desc, eq, gte, isNotNull, lte, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import type { AppDatabase } from "@/db";
import { accounts, categories, transactions } from "@/db/schema";
import {
  getJakartaMonthRangeUtc,
  jakartaEndOfDayUtcIso,
  jakartaStartOfDayUtcIso,
} from "@/lib/date";
import {
  listAccounts,
  listCategories,
} from "@/lib/queries/accounts-categories";
import {
  compareMonths,
  getMonthlySummary,
  monthSchema,
} from "@/lib/queries/summary";

const dateYmdSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Format tanggal harus YYYY-MM-DD");

export const sumByCategoryArgsSchema = z.object({
  month: monthSchema,
  categoryName: z.string().trim().min(1).optional(),
});

export const listTransactionsToolArgsSchema = z.object({
  from: dateYmdSchema.optional(),
  to: dateYmdSchema.optional(),
  categoryName: z.string().trim().min(1).optional(),
  accountName: z.string().trim().min(1).optional(),
  minAmount: z.number().int().nonnegative().optional(),
  maxAmount: z.number().int().nonnegative().optional(),
  type: z.enum(["expense", "income"]).optional(),
  limit: z.number().int().min(1).max(50).default(20),
});

export const topMerchantsArgsSchema = z.object({
  month: monthSchema.optional(),
  from: dateYmdSchema.optional(),
  to: dateYmdSchema.optional(),
  limit: z.number().int().min(1).max(20).default(5),
});

export const compareMonthsArgsSchema = z.object({
  monthA: monthSchema,
  monthB: monthSchema,
});

export async function sumByCategoryTool(
  db: AppDatabase,
  userId: string,
  rawArgs: unknown
) {
  const args = sumByCategoryArgsSchema.parse(rawArgs);
  const summary = await getMonthlySummary(db, userId, args.month);

  const filtered = args.categoryName
    ? summary.byCategory.filter(
        (c) =>
          c.categoryName.toLowerCase() === args.categoryName!.toLowerCase()
      )
    : summary.byCategory;

  return {
    month: summary.month,
    totalExpense: summary.totalExpense,
    totalIncome: summary.totalIncome,
    categories: filtered,
  };
}

export async function listTransactionsTool(
  db: AppDatabase,
  userId: string,
  rawArgs: unknown
) {
  const args = listTransactionsToolArgsSchema.parse(rawArgs);
  const conditions: SQL[] = [eq(transactions.userId, userId)];

  if (args.from) {
    const startUtc = jakartaStartOfDayUtcIso(args.from);
    if (startUtc) conditions.push(gte(transactions.occurredAt, startUtc));
  }
  if (args.to) {
    const endUtc = jakartaEndOfDayUtcIso(args.to);
    if (endUtc) conditions.push(lte(transactions.occurredAt, endUtc));
  }
  if (args.type) {
    conditions.push(eq(transactions.type, args.type));
  }
  if (args.minAmount !== undefined) {
    conditions.push(gte(transactions.amount, args.minAmount));
  }
  if (args.maxAmount !== undefined) {
    conditions.push(lte(transactions.amount, args.maxAmount));
  }

  if (args.categoryName) {
    const userCategories = await listCategories(db, userId);
    const matched = userCategories.find(
      (c) => c.name.toLowerCase() === args.categoryName!.toLowerCase()
    );
    if (!matched) {
      return { transactions: [], count: 0 };
    }
    conditions.push(eq(transactions.categoryId, matched.id));
  }

  if (args.accountName) {
    const userAccounts = await listAccounts(db, userId);
    const matched = userAccounts.find(
      (a) => a.name.toLowerCase() === args.accountName!.toLowerCase()
    );
    if (!matched) {
      return { transactions: [], count: 0 };
    }
    conditions.push(eq(transactions.accountId, matched.id));
  }

  const rows = await db
    .select({
      id: transactions.id,
      amount: transactions.amount,
      type: transactions.type,
      occurredAt: transactions.occurredAt,
      merchant: transactions.merchant,
      note: transactions.note,
      categoryName: categories.name,
      accountName: accounts.name,
    })
    .from(transactions)
    .leftJoin(
      categories,
      and(
        eq(transactions.categoryId, categories.id),
        eq(categories.userId, userId)
      )
    )
    .leftJoin(
      accounts,
      and(eq(transactions.accountId, accounts.id), eq(accounts.userId, userId))
    )
    .where(and(...conditions))
    .orderBy(desc(transactions.occurredAt), desc(transactions.createdAt))
    .limit(args.limit);

  return { transactions: rows, count: rows.length };
}

export async function topMerchantsTool(
  db: AppDatabase,
  userId: string,
  rawArgs: unknown
) {
  const args = topMerchantsArgsSchema.parse(rawArgs);
  const conditions: SQL[] = [
    eq(transactions.userId, userId),
    eq(transactions.type, "expense"),
    isNotNull(transactions.merchant),
  ];

  if (args.month) {
    const range = getJakartaMonthRangeUtc(args.month);
    if (range) {
      conditions.push(gte(transactions.occurredAt, range.startUtc));
      conditions.push(lte(transactions.occurredAt, range.endUtc));
    }
  } else {
    if (args.from) {
      const startUtc = jakartaStartOfDayUtcIso(args.from);
      if (startUtc) conditions.push(gte(transactions.occurredAt, startUtc));
    }
    if (args.to) {
      const endUtc = jakartaEndOfDayUtcIso(args.to);
      if (endUtc) conditions.push(lte(transactions.occurredAt, endUtc));
    }
  }

  const rows = await db
    .select({
      merchant: transactions.merchant,
      total: sql<number>`coalesce(sum(${transactions.amount}), 0)`,
      count: sql<number>`count(*)`,
    })
    .from(transactions)
    .where(and(...conditions))
    .groupBy(transactions.merchant)
    .orderBy(desc(sql`sum(${transactions.amount})`), desc(sql`count(*)`))
    .limit(args.limit);

  return {
    merchants: rows.map((r) => ({
      merchant: r.merchant ?? "",
      total: Number(r.total),
      count: Number(r.count),
    })),
  };
}

export async function compareMonthsTool(
  db: AppDatabase,
  userId: string,
  rawArgs: unknown
) {
  const args = compareMonthsArgsSchema.parse(rawArgs);
  return compareMonths(db, userId, args.monthA, args.monthB);
}
