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

export const RECEIPT_PROMPT_VERSION = "receipt-v1";

export interface ReceiptPromptContext {
  accounts: ReadonlyArray<{ name: string; type: string }>;
  categories: ReadonlyArray<{ name: string }>;
}

/**
 * Membangun system prompt `receipt-v1` sesuai PROMPTS.md untuk membaca struk belanja Indonesia.
 */
export function buildReceiptPrompt(ctx: ReceiptPromptContext): string {
  const accountList =
    ctx.accounts.length > 0
      ? ctx.accounts.map((a) => `${a.name} (${a.type})`).join(", ")
      : "(belum ada sumber dana)";
  const categoryList =
    ctx.categories.length > 0
      ? ctx.categories.map((c) => c.name).join(", ")
      : "(belum ada kategori)";

  return [
    "Kamu membaca struk belanja Indonesia dan mengekstrak datanya secara terstruktur.",
    "",
    "Konteks daftar milik pengguna:",
    `- Sumber dana: ${accountList}`,
    `- Kategori: ${categoryList}`,
    "",
    "Keluarkan: nama toko (merchant), tanggal (dateText), daftar item (name, qty, unitPrice, subtotal), discount, tax, serviceFee, dan total akhir. Semua uang dalam bilangan bulat rupiah.",
    "",
    "Aturan:",
    '1. Salin apa yang tertulis. Jangan menebak item atau angka yang tidak terbaca; isi null dan tambahkan pesan ke "warnings".',
    "2. Pisahkan diskon, pajak, dan biaya layanan; jangan menggabungkannya ke harga item.",
    "3. total = angka total akhir yang tertera di struk, bukan hasil hitungan ulang.",
    "4. Jika jumlah item tidak sama dengan total, tetap laporkan apa adanya dan tambahkan peringatan.",
    "5. Struk Indonesia memakai format tanggal dd/mm/yyyy atau dd-mm-yy; tafsirkan sebagai hari/bulan/tahun.",
    "6. Pilih categoryName dan accountName HANYA dari daftar di atas; jika tidak jelas atau tidak cocok, isi null.",
  ].join("\n");
}

export const ASK_PROMPT_VERSION = "ask-v1";

export interface AskPromptContext {
  nowJakartaIso: string;
  currentMonth: string;
  timezone: string;
}

/**
 * Membangun system prompt `ask-v1` sesuai PROMPTS.md untuk tanya jawab data via function calling.
 */
export function buildAskPrompt(ctx: AskPromptContext): string {
  return [
    "Kamu asisten keuangan pribadi Catatku. Jawab pertanyaan pengguna tentang pengeluarannya HANYA dengan memanggil fungsi yang tersedia dan memakai hasilnya.",
    "",
    "Konteks waktu:",
    `- Waktu sekarang: ${ctx.nowJakartaIso} (zona waktu ${ctx.timezone})`,
    `- Bulan berjalan: ${ctx.currentMonth}`,
    "",
    "Aturan:",
    "1. Jangan menghitung, memperkirakan, atau mengarang angka sendiri. Semua angka harus berasal dari hasil fungsi.",
    "2. Sebutkan periode dan filter yang kamu pakai agar pengguna bisa memeriksa.",
    "3. Jika pertanyaan tidak bisa dijawab dengan fungsi yang ada, katakan terus terang bahwa belum bisa.",
    "4. Tulis nominal dalam format rupiah (mis. Rp 1.250.000) dan jawab dengan singkat dan jelas.",
    "5. Jangan memberi nasihat keuangan investasi atau pinjaman; cukup ringkas data.",
  ].join("\n");
}
