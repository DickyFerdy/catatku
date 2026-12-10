import {
  existsSync,
  mkdirSync,
  readdirSync,
  statSync,
  unlinkSync,
} from "node:fs";
import { resolve } from "node:path";
import Database from "better-sqlite3";
import { JAKARTA_TIMEZONE } from "@/lib/date";
import { resolveDbPath } from "./index";

export const DEFAULT_BACKUP_KEEP = 14;
export const BACKUP_FILE_PREFIX = "catatku-backup-";

export interface BackupSqliteOptions {
  databaseUrl?: string;
  outputDir?: string;
  keep?: number;
  now?: Date;
}

export interface BackupSqliteResult {
  sourcePath: string;
  backupPath: string;
  sizeBytes: number;
  integrityOk: boolean;
  prunedCount: number;
}

function formatBackupTimestampJakarta(date: Date): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: JAKARTA_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(date);

  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value ?? "00";

  return `${get("year")}${get("month")}${get("day")}-${get("hour")}${get("minute")}${get("second")}`;
}

function getDefaultBackupDir(): string {
  const dataDir = process.env.DATA_DIR?.trim() || "./data";
  return resolve(process.cwd(), dataDir, "backups");
}

function resolveUniqueBackupPath(outputDir: string, now: Date): string {
  const baseStamp = formatBackupTimestampJakarta(now);
  const candidate = resolve(outputDir, `${BACKUP_FILE_PREFIX}${baseStamp}.db`);
  if (!existsSync(candidate)) {
    return candidate;
  }
  const ms = String(now.getMilliseconds()).padStart(3, "0");
  return resolve(outputDir, `${BACKUP_FILE_PREFIX}${baseStamp}-${ms}.db`);
}

function pruneOldBackups(outputDir: string, keep: number): number {
  if (keep <= 0) return 0;
  const files = readdirSync(outputDir)
    .filter((name) => name.startsWith(BACKUP_FILE_PREFIX) && name.endsWith(".db"))
    .sort()
    .reverse();

  let pruned = 0;
  for (const oldFile of files.slice(keep)) {
    unlinkSync(resolve(outputDir, oldFile));
    pruned += 1;
  }
  return pruned;
}

/**
 * Membuat backup file SQLite menggunakan SQLite Online Backup API (`better-sqlite3`),
 * memverifikasi integritasnya dengan `PRAGMA quick_check`, dan merotasi file lama.
 */
export async function backupSqliteDatabase(
  options: BackupSqliteOptions = {}
): Promise<BackupSqliteResult> {
  const rawSource = resolveDbPath(options.databaseUrl);
  if (rawSource === ":memory:") {
    throw new Error("Tidak dapat membuat backup untuk database :memory:.");
  }

  const absSource = resolve(process.cwd(), rawSource);
  if (!existsSync(absSource)) {
    throw new Error(`File database tidak ditemukan: ${absSource}`);
  }

  const outputDir = resolve(
    process.cwd(),
    options.outputDir ?? getDefaultBackupDir()
  );
  mkdirSync(outputDir, { recursive: true });

  const now = options.now ?? new Date();
  const backupPath = resolveUniqueBackupPath(outputDir, now);

  const sourceDb = new Database(absSource, { readonly: true });
  try {
    await sourceDb.backup(backupPath);
  } finally {
    sourceDb.close();
  }

  let integrityOk = false;
  const checkDb = new Database(backupPath, { readonly: true });
  try {
    const checkResult = checkDb.pragma("quick_check", { simple: true });
    integrityOk = checkResult === "ok";
  } finally {
    checkDb.close();
  }

  if (!integrityOk) {
    throw new Error("Verifikasi integritas backup SQLite gagal.");
  }

  const sizeBytes = statSync(backupPath).size;
  const keep = options.keep ?? DEFAULT_BACKUP_KEEP;
  const prunedCount = pruneOldBackups(outputDir, keep);

  return {
    sourcePath: absSource,
    backupPath,
    sizeBytes,
    integrityOk,
    prunedCount,
  };
}
