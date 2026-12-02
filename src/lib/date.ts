export const JAKARTA_TIMEZONE = "Asia/Jakarta";

/**
 * Mengonversi input tanggal/waktu (ISO UTC atau lokal Asia/Jakarta) ke ISO 8601 UTC.
 * Mengembalikan null jika format tidak valid.
 */
export function normalizeToUtcIso(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  let normalizedInput = trimmed;
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    normalizedInput = `${trimmed}T00:00:00+07:00`;
  } else if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(trimmed)) {
    normalizedInput = `${trimmed}:00+07:00`;
  } else if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(trimmed)) {
    normalizedInput = `${trimmed}+07:00`;
  }

  const ms = Date.parse(normalizedInput);
  if (Number.isNaN(ms)) {
    return null;
  }

  return new Date(ms).toISOString();
}

/**
 * Mengembalikan waktu saat ini dalam format YYYY-MM-DDTHH:mm di zona Asia/Jakarta.
 */
export function nowJakartaDateTimeInput(date = new Date()): string {
  const parts = new Intl.DateTimeFormat("sv-SE", {
    timeZone: JAKARTA_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(date);

  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value ?? "00";

  return `${get("year")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}`;
}

export function jakartaStartOfDayUtcIso(dateStr: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
  const ms = Date.parse(`${dateStr}T00:00:00.000+07:00`);
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}

export function jakartaEndOfDayUtcIso(dateStr: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
  const ms = Date.parse(`${dateStr}T23:59:59.999+07:00`);
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}

export function formatJakartaDateTime(utcIso: string): string {
  const date = new Date(utcIso);
  if (Number.isNaN(date.getTime())) return utcIso;
  return new Intl.DateTimeFormat("id-ID", {
    timeZone: JAKARTA_TIMEZONE,
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
}

export function utcIsoToJakartaDateTimeInput(utcIso: string): string {
  const date = new Date(utcIso);
  if (Number.isNaN(date.getTime())) return "";
  return nowJakartaDateTimeInput(date);
}

/**
 * Mengembalikan bulan berjalan dalam format YYYY-MM di zona Asia/Jakarta.
 */
export function currentJakartaMonth(date = new Date()): string {
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: JAKARTA_TIMEZONE,
    year: "numeric",
    month: "2-digit",
  }).format(date);
}

/**
 * Mengonversi YYYY-MM (Asia/Jakarta) menjadi rentang UTC [startUtc, endUtc].
 */
export function getJakartaMonthRangeUtc(
  month: string
): { startUtc: string; endUtc: string } | null {
  const match = month.match(/^(\d{4})-(\d{2})$/);
  if (!match?.[1] || !match[2]) return null;

  const year = Number.parseInt(match[1], 10);
  const mon = Number.parseInt(match[2], 10);
  if (mon < 1 || mon > 12) return null;

  const lastDay = new Date(Date.UTC(year, mon, 0)).getUTCDate();
  const startMs = Date.UTC(year, mon - 1, 1, 0 - 7, 0, 0, 0);
  const endMs = Date.UTC(year, mon - 1, lastDay, 23 - 7, 59, 59, 999);

  return {
    startUtc: new Date(startMs).toISOString(),
    endUtc: new Date(endMs).toISOString(),
  };
}

/**
 * Mengembalikan bulan sebelumnya dalam format YYYY-MM (mis. "2026-01" -> "2025-12").
 */
export function getPreviousMonth(month: string): string | null {
  const match = month.match(/^(\d{4})-(\d{2})$/);
  if (!match?.[1] || !match[2]) return null;

  const year = Number.parseInt(match[1], 10);
  const mon = Number.parseInt(match[2], 10);
  if (mon < 1 || mon > 12) return null;

  const prevYear = mon === 1 ? year - 1 : year;
  const prevMon = mon === 1 ? 12 : mon - 1;
  return `${prevYear}-${String(prevMon).padStart(2, "0")}`;
}
