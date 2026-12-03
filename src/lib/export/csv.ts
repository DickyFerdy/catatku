import { JAKARTA_TIMEZONE } from "@/lib/date";

export interface CsvTransactionRow {
  occurredAt: string;
  type: "expense" | "income";
  amount: number;
  categoryName: string | null;
  accountName: string | null;
  merchant: string | null;
  note: string | null;
  source: "manual" | "chat" | "receipt";
}

function formatJakartaIsoForCsv(utcIso: string): string {
  const date = new Date(utcIso);
  if (Number.isNaN(date.getTime())) return utcIso;
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: JAKARTA_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(date);
}

/**
 * Meng-escape nilai sel CSV dan melindungi kolom teks dari formula injection.
 */
export function escapeCsvCell(
  value: string | number | null | undefined,
  protectFormula = true
): string {
  if (value === null || value === undefined) return "";
  let str = String(value);

  if (
    protectFormula &&
    typeof value === "string" &&
    /^[=+\-@\t\r]/.test(str)
  ) {
    str = `'${str}`;
  }

  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

const CSV_HEADER = [
  "tanggal_wib",
  "tipe",
  "nominal_rp",
  "kategori",
  "sumber_dana",
  "toko",
  "catatan",
  "sumber",
].join(",");

export function transactionsToCsv(
  rows: ReadonlyArray<CsvTransactionRow>
): string {
  const lines = [CSV_HEADER];

  for (const row of rows) {
    lines.push(
      [
        escapeCsvCell(formatJakartaIsoForCsv(row.occurredAt), false),
        escapeCsvCell(row.type, false),
        escapeCsvCell(row.amount, false),
        escapeCsvCell(row.categoryName ?? ""),
        escapeCsvCell(row.accountName ?? ""),
        escapeCsvCell(row.merchant ?? ""),
        escapeCsvCell(row.note ?? ""),
        escapeCsvCell(row.source, false),
      ].join(",")
    );
  }

  return lines.join("\r\n");
}
