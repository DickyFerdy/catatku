import { normalizeToUtcIso } from "@/lib/date";

const JAKARTA_OFFSET_MS = 7 * 60 * 60 * 1000;

const WEEKDAYS: Record<string, number> = {
  minggu: 0,
  ahad: 0,
  senin: 1,
  selasa: 2,
  rabu: 3,
  kamis: 4,
  jumat: 5,
  "jum'at": 5,
  sabtu: 6,
};

interface JakartaParts {
  year: number;
  month: number; // 1-12
  day: number; // 1-31
  weekday: number; // 0 (Sun) - 6 (Sat)
}

function getJakartaParts(date: Date): JakartaParts {
  const shifted = new Date(date.getTime() + JAKARTA_OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    weekday: shifted.getUTCDay(),
  };
}

function jakartaCalendarToUtcIso(
  year: number,
  month: number,
  day: number,
  hour = 12,
  minute = 0
): string {
  const utcMs = Date.UTC(year, month - 1, day, hour - 7, minute, 0, 0);
  return new Date(utcMs).toISOString();
}

function addDaysJakarta(parts: JakartaParts, deltaDays: number): string {
  return jakartaCalendarToUtcIso(parts.year, parts.month, parts.day + deltaDays);
}

export interface ResolvedDate {
  utcIso: string;
  resolved: boolean;
}

/**
 * Menafsirkan ekspresi tanggal relatif atau eksplisit bahasa Indonesia
 * dalam zona waktu Asia/Jakarta lalu mengonversinya ke ISO 8601 UTC.
 */
export function resolveRelativeJakartaDate(
  dateText: string | null | undefined,
  now = new Date()
): ResolvedDate {
  if (!dateText || !dateText.trim()) {
    return { utcIso: now.toISOString(), resolved: true };
  }

  const text = dateText.trim().toLowerCase();
  const base = getJakartaParts(now);

  if (
    text === "hari ini" ||
    text === "sekarang" ||
    text === "tadi" ||
    text === "barusan"
  ) {
    return { utcIso: now.toISOString(), resolved: true };
  }

  if (text === "kemarin" || text === "kmrn") {
    return { utcIso: addDaysJakarta(base, -1), resolved: true };
  }

  if (text === "kemarin lusa") {
    return { utcIso: addDaysJakarta(base, -2), resolved: true };
  }

  if (text === "besok") {
    return { utcIso: addDaysJakarta(base, 1), resolved: true };
  }

  if (text === "lusa") {
    return { utcIso: addDaysJakarta(base, 2), resolved: true };
  }

  const daysAgoMatch = text.match(/^(\d+)\s+hari\s+(?:yang\s+)?lalu$/);
  if (daysAgoMatch?.[1]) {
    const n = Number.parseInt(daysAgoMatch[1], 10);
    return { utcIso: addDaysJakarta(base, -n), resolved: true };
  }

  if (text === "minggu lalu" || text === "pekan lalu" || text === "seminggu lalu") {
    return { utcIso: addDaysJakarta(base, -7), resolved: true };
  }

  if (text === "bulan lalu" || text === "sebulan lalu") {
    return {
      utcIso: jakartaCalendarToUtcIso(base.year, base.month - 1, base.day),
      resolved: true,
    };
  }

  const weekdayMatch = text.match(
    /^(?:hari\s+)?(minggu|ahad|senin|selasa|rabu|kamis|jumat|jum'at|sabtu)(?:\s+(?:lalu|kemarin|yang\s+lalu))?$/
  );
  if (weekdayMatch?.[1]) {
    const targetDay = WEEKDAYS[weekdayMatch[1]];
    if (targetDay !== undefined) {
      let diff = base.weekday - targetDay;
      if (diff <= 0) {
        diff += 7;
      }
      return { utcIso: addDaysJakarta(base, -diff), resolved: true };
    }
  }

  const dayOfMonthMatch = text.match(/^(?:tanggal|tgl)\s+(\d{1,2})$/);
  if (dayOfMonthMatch?.[1]) {
    const dayNum = Number.parseInt(dayOfMonthMatch[1], 10);
    const check = new Date(Date.UTC(base.year, base.month - 1, dayNum));
    if (
      dayNum >= 1 &&
      dayNum <= 31 &&
      check.getUTCMonth() === base.month - 1
    ) {
      return {
        utcIso: jakartaCalendarToUtcIso(base.year, base.month, dayNum),
        resolved: true,
      };
    }
    return { utcIso: now.toISOString(), resolved: false };
  }

  // Format tanggal Indonesia: dd/mm/yyyy atau dd-mm-yyyy
  const indoDateMatch = text.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/);
  if (indoDateMatch?.[1] && indoDateMatch[2] && indoDateMatch[3]) {
    const day = Number.parseInt(indoDateMatch[1], 10);
    const month = Number.parseInt(indoDateMatch[2], 10);
    const rawYear = Number.parseInt(indoDateMatch[3], 10);
    const year = indoDateMatch[3].length === 2 ? 2000 + rawYear : rawYear;
    const check = new Date(Date.UTC(year, month - 1, day));
    if (
      month >= 1 &&
      month <= 12 &&
      day >= 1 &&
      day <= 31 &&
      check.getUTCMonth() === month - 1
    ) {
      return {
        utcIso: jakartaCalendarToUtcIso(year, month, day),
        resolved: true,
      };
    }
    return { utcIso: now.toISOString(), resolved: false };
  }

  // Format YYYY-MM-DD (pakai jam 12:00 WIB agar berada di tanggal Jakarta yang tepat)
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    const iso = normalizeToUtcIso(`${text}T12:00`);
    if (iso) {
      return { utcIso: iso, resolved: true };
    }
  }

  const isoDirect = normalizeToUtcIso(dateText);
  if (isoDirect) {
    return { utcIso: isoDirect, resolved: true };
  }

  return { utcIso: now.toISOString(), resolved: false };
}
