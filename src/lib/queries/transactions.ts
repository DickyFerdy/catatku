import { randomUUID } from "node:crypto";
import { and, desc, eq, gte, lte, type SQL } from "drizzle-orm";
import { z } from "zod";
import type { AppDatabase } from "@/db";
import { accounts, categories, receipts, transactions } from "@/db/schema";
import {
  jakartaEndOfDayUtcIso,
  jakartaStartOfDayUtcIso,
  normalizeToUtcIso,
} from "@/lib/date";
import { markExtractionRunEdited } from "@/lib/queries/extraction-runs";
import {
  deleteReceiptImage,
  saveReceiptImage,
} from "@/lib/receipt/storage";

export const TRANSACTION_TYPES = ["expense", "income"] as const;
export const TRANSACTION_SOURCES = ["manual", "chat", "receipt"] as const;

const receiptItemInputSchema = z.object({
  name: z.string().trim().min(1),
  qty: z.number().positive(),
  price: z.number().int().nonnegative(),
});

export const createTransactionSchema = z.object({
  amount: z
    .number({ message: "Nominal harus berupa angka" })
    .int("Nominal harus bilangan bulat rupiah")
    .positive("Nominal harus lebih dari 0"),
  type: z.enum(TRANSACTION_TYPES, {
    message: "Tipe transaksi harus expense atau income",
  }),
  occurredAt: z.string().trim().min(1, "Tanggal transaksi wajib diisi"),
  merchant: z
    .string()
    .trim()
    .max(100, "Nama toko maksimal 100 karakter")
    .nullable()
    .optional(),
  note: z
    .string()
    .trim()
    .max(500, "Catatan maksimal 500 karakter")
    .nullable()
    .optional(),
  categoryId: z.string().trim().min(1).nullable().optional(),
  accountId: z.string().trim().min(1).nullable().optional(),
  source: z.enum(TRANSACTION_SOURCES).default("manual"),
  extractionRunId: z.string().trim().min(1).nullable().optional(),
  userEdited: z.boolean().optional(),
  receiptItems: z.array(receiptItemInputSchema).optional(),
});

export type CreateTransactionInput = z.infer<typeof createTransactionSchema>;

export const updateTransactionSchema = createTransactionSchema.omit({
  source: true,
});

export type UpdateTransactionInput = z.infer<typeof updateTransactionSchema>;

async function validateTransactionRefs(
  db: AppDatabase,
  userId: string,
  input: {
    occurredAt: string;
    categoryId?: string | null;
    accountId?: string | null;
  }
) {
  const occurredAtUtc = normalizeToUtcIso(input.occurredAt);
  if (!occurredAtUtc) {
    return {
      ok: false as const,
      status: 400 as const,
      error: "Format tanggal tidak valid",
    };
  }

  const categoryId = input.categoryId || null;
  if (categoryId) {
    const foundCategory = await db
      .select({ id: categories.id })
      .from(categories)
      .where(
        and(eq(categories.id, categoryId), eq(categories.userId, userId))
      )
      .limit(1);

    if (foundCategory.length === 0) {
      return {
        ok: false as const,
        status: 400 as const,
        error: "Kategori tidak ditemukan",
      };
    }
  }

  const accountId = input.accountId || null;
  if (accountId) {
    const foundAccount = await db
      .select({ id: accounts.id })
      .from(accounts)
      .where(and(eq(accounts.id, accountId), eq(accounts.userId, userId)))
      .limit(1);

    if (foundAccount.length === 0) {
      return {
        ok: false as const,
        status: 400 as const,
        error: "Sumber dana tidak ditemukan",
      };
    }
  }

  return { ok: true as const, occurredAtUtc, categoryId, accountId };
}

export async function createTransaction(
  db: AppDatabase,
  userId: string,
  input: CreateTransactionInput,
  options?: { receiptImageBuffer?: Buffer | null }
) {
  const refs = await validateTransactionRefs(db, userId, input);
  if (!refs.ok) return refs;

  const id = randomUUID();
  const createdAt = new Date().toISOString();
  const merchant = input.merchant ? input.merchant : null;
  const note = input.note ? input.note : null;

  let receiptId: string | null = null;
  const hasItems = Boolean(input.receiptItems && input.receiptItems.length > 0);
  const imageBuffer = options?.receiptImageBuffer ?? null;

  if (hasItems || imageBuffer) {
    receiptId = randomUUID();
    let imagePath: string | null = null;
    if (imageBuffer) {
      imagePath = await saveReceiptImage(userId, receiptId, imageBuffer);
    }

    await db.insert(receipts).values({
      id: receiptId,
      userId,
      imagePath,
      itemsJson: JSON.stringify(input.receiptItems ?? []),
      total: input.amount,
      createdAt,
    });
  }

  await db.insert(transactions).values({
    id,
    userId,
    amount: input.amount,
    type: input.type,
    occurredAt: refs.occurredAtUtc,
    merchant,
    note,
    categoryId: refs.categoryId,
    accountId: refs.accountId,
    source: input.source,
    receiptId,
    createdAt,
  });

  if (input.extractionRunId) {
    await markExtractionRunEdited(
      db,
      userId,
      input.extractionRunId,
      Boolean(input.userEdited)
    );
  }

  return {
    ok: true as const,
    transaction: {
      id,
      userId,
      amount: input.amount,
      type: input.type,
      occurredAt: refs.occurredAtUtc,
      merchant,
      note,
      categoryId: refs.categoryId,
      accountId: refs.accountId,
      source: input.source,
      createdAt,
    },
  };
}

export async function updateTransaction(
  db: AppDatabase,
  userId: string,
  transactionId: string,
  input: UpdateTransactionInput
) {
  const refs = await validateTransactionRefs(db, userId, input);
  if (!refs.ok) return refs;

  const merchant = input.merchant ? input.merchant : null;
  const note = input.note ? input.note : null;

  const result = await db
    .update(transactions)
    .set({
      amount: input.amount,
      type: input.type,
      occurredAt: refs.occurredAtUtc,
      merchant,
      note,
      categoryId: refs.categoryId,
      accountId: refs.accountId,
    })
    .where(
      and(eq(transactions.id, transactionId), eq(transactions.userId, userId))
    );

  if (result.changes === 0) {
    return {
      ok: false as const,
      status: 404 as const,
      error: "Transaksi tidak ditemukan",
    };
  }

  return {
    ok: true as const,
    transaction: {
      id: transactionId,
      amount: input.amount,
      type: input.type,
      occurredAt: refs.occurredAtUtc,
      merchant,
      note,
      categoryId: refs.categoryId,
      accountId: refs.accountId,
    },
  };
}

export async function deleteTransaction(
  db: AppDatabase,
  userId: string,
  transactionId: string
) {
  const existing = await db
    .select({ id: transactions.id, receiptId: transactions.receiptId })
    .from(transactions)
    .where(
      and(eq(transactions.id, transactionId), eq(transactions.userId, userId))
    )
    .limit(1);

  const txRow = existing[0];
  if (!txRow) {
    return {
      ok: false as const,
      status: 404 as const,
      error: "Transaksi tidak ditemukan",
    };
  }

  await db
    .delete(transactions)
    .where(
      and(eq(transactions.id, transactionId), eq(transactions.userId, userId))
    );

  if (txRow.receiptId) {
    const [receiptRow] = await db
      .select({ id: receipts.id, imagePath: receipts.imagePath })
      .from(receipts)
      .where(
        and(eq(receipts.id, txRow.receiptId), eq(receipts.userId, userId))
      )
      .limit(1);

    if (receiptRow) {
      await deleteReceiptImage(receiptRow.imagePath);
      await db
        .delete(receipts)
        .where(
          and(eq(receipts.id, txRow.receiptId), eq(receipts.userId, userId))
        );
    }
  }

  return { ok: true as const };
}

const dateFilterRegex = /^\d{4}-\d{2}-\d{2}$/;

export const listTransactionsFilterSchema = z.object({
  from: z
    .string()
    .regex(dateFilterRegex, "Format tanggal 'from' harus YYYY-MM-DD")
    .optional(),
  to: z
    .string()
    .regex(dateFilterRegex, "Format tanggal 'to' harus YYYY-MM-DD")
    .optional(),
  categoryId: z.string().trim().min(1).optional(),
  accountId: z.string().trim().min(1).optional(),
});

export type ListTransactionsFilter = z.infer<
  typeof listTransactionsFilterSchema
>;

export async function listTransactions(
  db: AppDatabase,
  userId: string,
  filter: ListTransactionsFilter = {}
) {
  const conditions: SQL[] = [eq(transactions.userId, userId)];

  if (filter.from) {
    const startUtc = jakartaStartOfDayUtcIso(filter.from);
    if (startUtc) {
      conditions.push(gte(transactions.occurredAt, startUtc));
    }
  }

  if (filter.to) {
    const endUtc = jakartaEndOfDayUtcIso(filter.to);
    if (endUtc) {
      conditions.push(lte(transactions.occurredAt, endUtc));
    }
  }

  if (filter.categoryId) {
    conditions.push(eq(transactions.categoryId, filter.categoryId));
  }

  if (filter.accountId) {
    conditions.push(eq(transactions.accountId, filter.accountId));
  }

  return db
    .select({
      id: transactions.id,
      amount: transactions.amount,
      type: transactions.type,
      occurredAt: transactions.occurredAt,
      merchant: transactions.merchant,
      note: transactions.note,
      categoryId: transactions.categoryId,
      categoryName: categories.name,
      accountId: transactions.accountId,
      accountName: accounts.name,
      source: transactions.source,
      createdAt: transactions.createdAt,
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
    .orderBy(desc(transactions.occurredAt), desc(transactions.createdAt));
}
