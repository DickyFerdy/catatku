import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { createDb } from "@/db";
import { backupSqliteDatabase } from "@/db/backup";
import { runMigrations } from "@/db/migrate";
import { users } from "@/db/schema";
import { createTransaction } from "@/lib/queries/transactions";

describe("SQLite database backup", () => {
  const tempDirs: string[] = [];

  function makeTempDir(): string {
    const dir = mkdtempSync(join(tmpdir(), "catatku-backup-test-"));
    tempDirs.push(dir);
    return dir;
  }

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  it("creates an integrity-verified online SQLite backup preserving users and transactions", async () => {
    const dir = makeTempDir();
    const dbPath = join(dir, "app.db");
    const backupDir = join(dir, "backups");

    runMigrations(dbPath);

    const conn = createDb(dbPath);
    try {
      await conn.db.insert(users).values({
        id: "user-bkp-1",
        email: "backup@example.com",
        passwordHash: "hash-placeholder",
        createdAt: "2026-12-10T10:00:00.000Z",
      });
      await createTransaction(conn.db, "user-bkp-1", {
        amount: 45000,
        type: "expense",
        occurredAt: "2026-12-10T12:00",
        merchant: "Warung Backup",
        source: "manual",
      });
    } finally {
      conn.sqlite.close();
    }

    const result = await backupSqliteDatabase({
      databaseUrl: dbPath,
      outputDir: backupDir,
      now: new Date("2026-12-10T14:50:00.000Z"),
    });

    expect(result.integrityOk).toBe(true);
    expect(result.sizeBytes).toBeGreaterThan(0);
    expect(result.prunedCount).toBe(0);
    expect(existsSync(result.backupPath)).toBe(true);

    const verifyDb = new Database(result.backupPath, { readonly: true });
    try {
      const userRow = verifyDb
        .prepare("SELECT id, email FROM users WHERE id = ?")
        .get("user-bkp-1") as { id: string; email: string } | undefined;
      expect(userRow).toEqual({
        id: "user-bkp-1",
        email: "backup@example.com",
      });

      const txRow = verifyDb
        .prepare(
          "SELECT amount, merchant FROM transactions WHERE user_id = ?"
        )
        .get("user-bkp-1") as { amount: number; merchant: string } | undefined;
      expect(txRow).toEqual({
        amount: 45000,
        merchant: "Warung Backup",
      });
    } finally {
      verifyDb.close();
    }
  });

  it("rotates old backups according to keep limit", async () => {
    const dir = makeTempDir();
    const dbPath = join(dir, "app.db");
    const backupDir = join(dir, "backups");
    runMigrations(dbPath);

    const r1 = await backupSqliteDatabase({
      databaseUrl: dbPath,
      outputDir: backupDir,
      keep: 2,
      now: new Date("2026-12-10T10:00:01.000Z"),
    });
    const r2 = await backupSqliteDatabase({
      databaseUrl: dbPath,
      outputDir: backupDir,
      keep: 2,
      now: new Date("2026-12-10T10:00:02.000Z"),
    });
    const r3 = await backupSqliteDatabase({
      databaseUrl: dbPath,
      outputDir: backupDir,
      keep: 2,
      now: new Date("2026-12-10T10:00:03.000Z"),
    });

    expect(r1.prunedCount).toBe(0);
    expect(r2.prunedCount).toBe(0);
    expect(r3.prunedCount).toBe(1);

    const remaining = readdirSync(backupDir).sort();
    expect(remaining).toHaveLength(2);
    expect(existsSync(r1.backupPath)).toBe(false);
    expect(existsSync(r2.backupPath)).toBe(true);
    expect(existsSync(r3.backupPath)).toBe(true);
  });

  it("rejects :memory: or missing source database files", async () => {
    await expect(
      backupSqliteDatabase({ databaseUrl: ":memory:" })
    ).rejects.toThrow(":memory:");

    const dir = makeTempDir();
    await expect(
      backupSqliteDatabase({ databaseUrl: join(dir, "missing.db") })
    ).rejects.toThrow("File database tidak ditemukan");
  });
});
