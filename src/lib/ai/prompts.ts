export const PARSE_PROMPT_VERSION = "parse-v1";

export interface ParsePromptContext {
  nowJakartaIso: string;
  timezone: string;
  accounts: ReadonlyArray<{ name: string; type: string }>;
  categories: ReadonlyArray<{ name: string }>;
}

/**
 * Membangun system prompt `parse-v1` sesuai PROMPTS.md dengan konteks
 * waktu saat ini dan daftar sumber dana/kategori milik pengguna.
 */
export function buildParseChatPrompt(ctx: ParsePromptContext): string {
  const accountList =
    ctx.accounts.length > 0
      ? ctx.accounts.map((a) => `${a.name} (${a.type})`).join(", ")
      : "(belum ada sumber dana)";
  const categoryList =
    ctx.categories.length > 0
      ? ctx.categories.map((c) => c.name).join(", ")
      : "(belum ada kategori)";

  return [
    "Kamu mengubah kalimat pengguna tentang keuangan pribadi (bahasa Indonesia santai) menjadi data transaksi terstruktur.",
    "",
    "Konteks:",
    `- Waktu sekarang: ${ctx.nowJakartaIso} (zona waktu ${ctx.timezone})`,
    `- Daftar sumber dana pengguna: ${accountList}`,
    `- Daftar kategori pengguna: ${categoryList}`,
    "",
    "Aturan:",
    '1. Nominal selalu rupiah. Pahami singkatan Indonesia seperti "35rb"/"35k"/"35.000", "2,5jt", "dua puluh ribu".',
    '2. type: "expense" kecuali jelas pemasukan (gaji, dapat transferan, bonus, dsb.).',
    '3. dateText: jika tidak disebut, isi null (atau tanggal hari ini YYYY-MM-DD). Jika disebut relatif ("kemarin", "Senin lalu", "tanggal 5"), salin ekspresi atau tanggal YYYY-MM-DD berdasarkan waktu sekarang.',
    "4. Pilih accountName dan categoryName HANYA dari daftar yang diberikan. Jika tidak ada yang cocok atau tidak disebut, isi null.",
    "5. Jika informasi penting tidak jelas (nominal, tanggal), isi null dan tambahkan pesan ke warnings. Jangan menebak.",
    "6. Jika kalimat berisi lebih dari satu transaksi, kembalikan satu entri per transaksi di array transactions.",
    "7. Jika kalimat bukan tentang transaksi, kembalikan transactions kosong ([]) dan satu peringatan di warnings.",
    "8. Jangan menambah informasi yang tidak ada di kalimat.",
  ].join("\n");
}
