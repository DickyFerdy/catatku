const UNIT_MULTIPLIERS: Record<string, number> = {
  rb: 1_000,
  ribu: 1_000,
  k: 1_000,
  jt: 1_000_000,
  juta: 1_000_000,
  miliar: 1_000_000_000,
  milyar: 1_000_000_000,
  ratus: 100,
};

const DIGIT_WORDS: Record<string, number> = {
  nol: 0,
  satu: 1,
  se: 1,
  dua: 2,
  tiga: 3,
  empat: 4,
  lima: 5,
  enam: 6,
  tujuh: 7,
  delapan: 8,
  sembilan: 9,
};

const SCALE_WORDS: Record<string, number> = {
  rb: 1_000,
  ribu: 1_000,
  k: 1_000,
  jt: 1_000_000,
  juta: 1_000_000,
  miliar: 1_000_000_000,
  milyar: 1_000_000_000,
};

function parseNumericWithOptionalUnit(cleaned: string): number | null {
  const match = cleaned.match(
    /^([\d.,]+)\s*(rb|ribu|k|jt|juta|miliar|milyar|ratus)?$/
  );
  if (!match) return null;

  const numPart = match[1];
  const unit = match[2];
  if (!numPart) return null;

  let base: number;
  if (unit) {
    if (/^\d{1,3}(\.\d{3})+$/.test(numPart)) {
      base = Number.parseFloat(numPart.replace(/\./g, ""));
    } else {
      base = Number.parseFloat(numPart.replace(",", "."));
    }
    if (!Number.isFinite(base)) return null;
    const multiplier = UNIT_MULTIPLIERS[unit];
    if (!multiplier) return null;
    const result = Math.round(base * multiplier);
    return Number.isSafeInteger(result) ? result : null;
  }

  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(numPart)) {
    base = Number.parseFloat(numPart.replace(/\./g, "").replace(",", "."));
  } else if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(numPart)) {
    base = Number.parseFloat(numPart.replace(/,/g, ""));
  } else {
    base = Number.parseFloat(numPart.replace(",", "."));
  }

  if (!Number.isFinite(base)) return null;
  const result = Math.round(base);
  return Number.isSafeInteger(result) ? result : null;
}

function parseIndonesianWords(cleaned: string): number | null {
  const expanded = cleaned
    .replace(/\bseribu\b/g, "se ribu")
    .replace(/\bseratus\b/g, "se ratus")
    .replace(/\bsejuta\b/g, "se juta")
    .replace(/\bsepuluh\b/g, "se puluh")
    .replace(/\bsebelas\b/g, "se belas")
    .replace(/\bsemiliar\b/g, "se miliar")
    .replace(/\bsemilyar\b/g, "se milyar");

  const tokens = expanded.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return null;

  let total = 0;
  let group = 0;
  let sub = 0;
  let seenNumberToken = false;

  for (const token of tokens) {
    if (token === "rupiah" || token === "rp") {
      continue;
    }

    if (token in DIGIT_WORDS) {
      sub += DIGIT_WORDS[token]!;
      seenNumberToken = true;
    } else if (token === "setengah") {
      sub += 0.5;
      seenNumberToken = true;
    } else if (token === "belas") {
      group += (sub === 0 ? 1 : sub) + 10;
      sub = 0;
      seenNumberToken = true;
    } else if (token === "puluh") {
      group += (sub === 0 ? 1 : sub) * 10;
      sub = 0;
      seenNumberToken = true;
    } else if (token === "ratus") {
      group += (sub === 0 ? 1 : sub) * 100;
      sub = 0;
      seenNumberToken = true;
    } else if (token in SCALE_WORDS) {
      const scale = SCALE_WORDS[token]!;
      const value = group + sub;
      total += (value === 0 ? 1 : value) * scale;
      group = 0;
      sub = 0;
      seenNumberToken = true;
    } else if (/^\d+([.,]\d+)?$/.test(token)) {
      sub += Number.parseFloat(token.replace(",", "."));
      seenNumberToken = true;
    } else {
      return null;
    }
  }

  if (!seenNumberToken) return null;
  const result = Math.round(total + group + sub);
  return Number.isSafeInteger(result) && result >= 0 ? result : null;
}

/**
 * Menormalisasi nominal uang bahasa Indonesia menjadi bilangan bulat rupiah.
 * Mendukung angka, format Rp, singkatan (35rb, 35k, 2,5jt), dan kata bilangan.
 * Mengembalikan null jika input tidak dapat diparsing atau negatif.
 */
export function normalizeIndonesianAmount(
  input: number | string | null | undefined
): number | null {
  if (input === null || input === undefined) return null;

  if (typeof input === "number") {
    if (!Number.isFinite(input) || input < 0) return null;
    const rounded = Math.round(input);
    return Number.isSafeInteger(rounded) ? rounded : null;
  }

  if (typeof input !== "string") return null;

  const trimmed = input.trim().toLowerCase();
  if (!trimmed || trimmed.startsWith("-")) return null;

  const cleaned = trimmed
    .replace(/^(rp\.?|idr)\s*/i, "")
    .replace(/,-$/, "")
    .trim();

  if (!cleaned) return null;

  const numericResult = parseNumericWithOptionalUnit(cleaned);
  if (numericResult !== null) return numericResult;

  return parseIndonesianWords(cleaned);
}
