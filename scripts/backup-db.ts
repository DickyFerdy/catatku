import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { backupSqliteDatabase, DEFAULT_BACKUP_KEEP } from "@/db/backup";

function loadDotEnvIfNeeded(): void {
  const envPath = resolve(process.cwd(), ".env");
  if (!existsSync(envPath)) return;

  const content = readFileSync(envPath, "utf8");
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let val = trimmed.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) {
      process.env[key] = val;
    }
  }
}

function parseStringFlag(name: string): string | undefined {
  const prefix = `--${name}=`;
  const arg = process.argv.find((a) => a.startsWith(prefix));
  return arg ? arg.slice(prefix.length) : undefined;
}

function parseNumberFlag(name: string): number | undefined {
  const raw = parseStringFlag(name);
  if (!raw) return undefined;
  const num = Number.parseInt(raw, 10);
  return Number.isFinite(num) && num >= 0 ? num : undefined;
}

async function main() {
  loadDotEnvIfNeeded();

  const outputDir = parseStringFlag("out");
  const keep = parseNumberFlag("keep") ?? DEFAULT_BACKUP_KEEP;

  const result = await backupSqliteDatabase({ outputDir, keep });
  const sizeKb = (result.sizeBytes / 1024).toFixed(1);

  console.log("Backup SQLite berhasil:");
  console.log(`- Sumber    : ${result.sourcePath}`);
  console.log(`- File      : ${result.backupPath}`);
  console.log(`- Ukuran    : ${sizeKb} KB`);
  console.log(`- Integritas: ${result.integrityOk ? "OK" : "GAGAL"}`);
  console.log(`- Dihapus   : ${result.prunedCount} backup lama`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
