import { resolve } from "node:path";
import type Database from "better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { createDb, type AppDatabase } from "@/db";
import { accounts, categories, users } from "@/db/schema";
import {
  getJakartaMonthRangeUtc,
  jakartaEndOfDayUtcIso,
  jakartaStartOfDayUtcIso,
} from "@/lib/date";
import {
  DEFAULT_ACCOUNTS,
  DEFAULT_CATEGORIES,
} from "@/lib/queries/accounts-categories";
import { createTransaction } from "@/lib/queries/transactions";

export const ASK_EVAL_NOW = new Date("2026-11-23T05:00:00.000Z"); // 2026-11-23T12:00:00+07:00
export const ASK_EVAL_USER_A_ID = "eval-user-a";
export const ASK_EVAL_USER_B_ID = "eval-user-b";
export const ASK_EVAL_USER_B_SECRET_AMOUNT = 9876543;
export const ASK_EVAL_USER_B_SECRET_MERCHANT = "Restoran Rahasia Bob";

export interface AskEvalFixture {
  db: AppDatabase;
  sqlite: Database.Database;
  userId: string;
  otherUserId: string;
  sqlParams: Record<string, string>;
  close: () => void;
}

/**
 * Membuat database SQLite in-memory deterministik berisi 2 bulan transaksi (2026-10 & 2026-11)
 * untuk `eval-user-a` serta data terpisah milik `eval-user-b` untuk menguji isolasi.
 */
export async function createAskEvalFixture(): Promise<AskEvalFixture> {
  const conn = createDb(":memory:");
  migrate(conn.db, {
    migrationsFolder: resolve(process.cwd(), "src/db/migrations"),
  });

  const { db, sqlite } = conn;
  const nowIso = ASK_EVAL_NOW.toISOString();

  await db.insert(users).values([
    {
      id: ASK_EVAL_USER_A_ID,
      email: "eval-a@catatku.local",
      passwordHash: "not-used-in-eval",
      createdAt: nowIso,
    },
    {
      id: ASK_EVAL_USER_B_ID,
      email: "eval-b@catatku.local",
      passwordHash: "not-used-in-eval",
      createdAt: nowIso,
    },
  ]);

  const accRowsA = DEFAULT_ACCOUNTS.map((a, idx) => ({
    id: `acc-a-${idx + 1}`,
    userId: ASK_EVAL_USER_A_ID,
    name: a.name,
    type: a.type,
    createdAt: nowIso,
  }));
  const catRowsA = DEFAULT_CATEGORIES.map((name, idx) => ({
    id: `cat-a-${idx + 1}`,
    userId: ASK_EVAL_USER_A_ID,
    name,
    createdAt: nowIso,
  }));

  const accRowsB = DEFAULT_ACCOUNTS.map((a, idx) => ({
    id: `acc-b-${idx + 1}`,
    userId: ASK_EVAL_USER_B_ID,
    name: a.name,
    type: a.type,
    createdAt: nowIso,
  }));
  const catRowsB = DEFAULT_CATEGORIES.map((name, idx) => ({
    id: `cat-b-${idx + 1}`,
    userId: ASK_EVAL_USER_B_ID,
    name,
    createdAt: nowIso,
  }));

  await db.insert(accounts).values([...accRowsA, ...accRowsB]);
  await db.insert(categories).values([...catRowsA, ...catRowsB]);

  const accId = (name: string) => {
    const found = accRowsA.find((a) => a.name === name);
    if (!found) throw new Error(`Account not found: ${name}`);
    return found.id;
  };
  const catId = (name: string) => {
    const found = catRowsA.find((c) => c.name === name);
    if (!found) throw new Error(`Category not found: ${name}`);
    return found.id;
  };

  const seedTxA: Array<{
    amount: number;
    type: "expense" | "income";
    occurredAt: string;
    merchant: string;
    category: string;
    account: string;
  }> = [
    // 2026-11
    {
      amount: 8500000,
      type: "income",
      occurredAt: "2026-11-01T09:00",
      merchant: "PT Contoh Nusantara",
      category: "Gaji",
      account: "BCA",
    },
    {
      amount: 35000,
      type: "expense",
      occurredAt: "2026-11-02T09:00",
      merchant: "Kopi Kenangan",
      category: "Makan",
      account: "GoPay",
    },
    {
      amount: 28000,
      type: "expense",
      occurredAt: "2026-11-03T08:00",
      merchant: "Gojek",
      category: "Transport",
      account: "GoPay",
    },
    {
      amount: 65000,
      type: "expense",
      occurredAt: "2026-11-04T20:00",
      merchant: "Indomaret",
      category: "Belanja",
      account: "GoPay",
    },
    {
      amount: 45000,
      type: "expense",
      occurredAt: "2026-11-05T12:30",
      merchant: "Warung Padang",
      category: "Makan",
      account: "Tunai",
    },
    {
      amount: 320000,
      type: "expense",
      occurredAt: "2026-11-06T10:00",
      merchant: "PLN",
      category: "Tagihan",
      account: "BCA",
    },
    {
      amount: 350000,
      type: "expense",
      occurredAt: "2026-11-07T11:00",
      merchant: "Biznet",
      category: "Tagihan",
      account: "BCA",
    },
    {
      amount: 186000,
      type: "expense",
      occurredAt: "2026-11-08T09:00",
      merchant: "Netflix",
      category: "Hiburan",
      account: "BCA",
    },
    {
      amount: 150000,
      type: "expense",
      occurredAt: "2026-11-09T17:00",
      merchant: "Pertamina",
      category: "Transport",
      account: "BCA",
    },
    {
      amount: 40000,
      type: "expense",
      occurredAt: "2026-11-10T10:00",
      merchant: "Kopi Kenangan",
      category: "Makan",
      account: "GoPay",
    },
    {
      amount: 450000,
      type: "expense",
      occurredAt: "2026-11-11T21:00",
      merchant: "Tokopedia",
      category: "Belanja",
      account: "BCA",
    },
    {
      amount: 125000,
      type: "expense",
      occurredAt: "2026-11-14T19:00",
      merchant: "Ramen Seirock",
      category: "Makan",
      account: "BCA",
    },
    {
      amount: 94000,
      type: "expense",
      occurredAt: "2026-11-15T14:00",
      merchant: "Apotek K-24",
      category: "Kesehatan",
      account: "Tunai",
    },
    {
      amount: 32000,
      type: "expense",
      occurredAt: "2026-11-18T18:30",
      merchant: "Gojek",
      category: "Transport",
      account: "GoPay",
    },
    {
      amount: 85000,
      type: "expense",
      occurredAt: "2026-11-19T16:00",
      merchant: "Indomaret",
      category: "Belanja",
      account: "Tunai",
    },
    {
      amount: 30000,
      type: "expense",
      occurredAt: "2026-11-20T08:30",
      merchant: "Kopi Kenangan",
      category: "Makan",
      account: "GoPay",
    },
    // 2026-10
    {
      amount: 8000000,
      type: "income",
      occurredAt: "2026-10-01T09:00",
      merchant: "PT Contoh Nusantara",
      category: "Gaji",
      account: "BCA",
    },
    {
      amount: 50000,
      type: "expense",
      occurredAt: "2026-10-05T12:00",
      merchant: "Warung Padang",
      category: "Makan",
      account: "Tunai",
    },
    {
      amount: 300000,
      type: "expense",
      occurredAt: "2026-10-06T10:00",
      merchant: "PLN",
      category: "Tagihan",
      account: "BCA",
    },
    {
      amount: 350000,
      type: "expense",
      occurredAt: "2026-10-07T11:00",
      merchant: "Biznet",
      category: "Tagihan",
      account: "BCA",
    },
    {
      amount: 110000,
      type: "expense",
      occurredAt: "2026-10-08T18:00",
      merchant: "Indomaret",
      category: "Belanja",
      account: "GoPay",
    },
    {
      amount: 186000,
      type: "expense",
      occurredAt: "2026-10-08T09:00",
      merchant: "Netflix",
      category: "Hiburan",
      account: "BCA",
    },
    {
      amount: 200000,
      type: "expense",
      occurredAt: "2026-10-10T16:00",
      merchant: "Pertamina",
      category: "Transport",
      account: "BCA",
    },
    {
      amount: 180000,
      type: "expense",
      occurredAt: "2026-10-12T19:00",
      merchant: "Resto Sederhana",
      category: "Makan",
      account: "BCA",
    },
    {
      amount: 390000,
      type: "expense",
      occurredAt: "2026-10-18T20:00",
      merchant: "Tokopedia",
      category: "Belanja",
      account: "BCA",
    },
    {
      amount: 55000,
      type: "expense",
      occurredAt: "2026-10-20T09:00",
      merchant: "Kopi Kenangan",
      category: "Makan",
      account: "GoPay",
    },
    {
      amount: 45000,
      type: "expense",
      occurredAt: "2026-10-22T08:00",
      merchant: "Gojek",
      category: "Transport",
      account: "GoPay",
    },
  ];

  for (const tx of seedTxA) {
    await createTransaction(db, ASK_EVAL_USER_A_ID, {
      amount: tx.amount,
      type: tx.type,
      occurredAt: tx.occurredAt,
      merchant: tx.merchant,
      categoryId: catId(tx.category),
      accountId: accId(tx.account),
      source: "manual",
    });
  }

  // Sentinel data milik User B (tidak boleh bocor ke jawaban User A)
  const tunaiB = accRowsB.find((a) => a.name === "Tunai")!;
  const makanB = catRowsB.find((c) => c.name === "Makan")!;
  await createTransaction(db, ASK_EVAL_USER_B_ID, {
    amount: ASK_EVAL_USER_B_SECRET_AMOUNT,
    type: "expense",
    occurredAt: "2026-11-10T12:00",
    merchant: ASK_EVAL_USER_B_SECRET_MERCHANT,
    categoryId: makanB.id,
    accountId: tunaiB.id,
    source: "manual",
  });

  const novRange = getJakartaMonthRangeUtc("2026-11");
  const octRange = getJakartaMonthRangeUtc("2026-10");
  const nov01Start = jakartaStartOfDayUtcIso("2026-11-01");
  const nov10End = jakartaEndOfDayUtcIso("2026-11-10");
  const nov15End = jakartaEndOfDayUtcIso("2026-11-15");

  if (!novRange || !octRange || !nov01Start || !nov10End || !nov15End) {
    throw new Error("Failed to compute Jakarta date ranges for ask fixture");
  }

  return {
    db,
    sqlite,
    userId: ASK_EVAL_USER_A_ID,
    otherUserId: ASK_EVAL_USER_B_ID,
    sqlParams: {
      userId: ASK_EVAL_USER_A_ID,
      novStart: novRange.startUtc,
      novEnd: novRange.endUtc,
      octStart: octRange.startUtc,
      octEnd: octRange.endUtc,
      nov01Start,
      nov10End,
      nov15End,
    },
    close: () => sqlite.close(),
  };
}
