import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import sharp from "sharp";

function escapeXml(str) {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatRp(amount) {
  return amount.toLocaleString("id-ID");
}

function toIndoDate(ymd) {
  const [y, m, d] = ymd.split("-");
  return `${d}/${m}/${y}`;
}

const RECEIPT_SPECS = [
  {
    id: "r001",
    condition: "minimarket",
    merchant: "MINIMART CONTOH 01",
    date: "2026-11-20",
    items: [
      { name: "ROTI TAWAR", qty: 1, unitPrice: 15000 },
      { name: "SUSU UHT 1L", qty: 2, unitPrice: 18500 },
      { name: "AIR MINERAL", qty: 2, unitPrice: 4000 },
    ],
    discount: 0,
    tax: 0,
    serviceFee: 0,
  },
  {
    id: "r002",
    condition: "minimarket_diskon",
    merchant: "SWALAYAN CONTOH 02",
    date: "2026-11-21",
    items: [
      { name: "MIE INSTAN", qty: 5, unitPrice: 3200 },
      { name: "MINYAK GORENG 1L", qty: 1, unitPrice: 19500 },
      { name: "GULA PASIR 1KG", qty: 1, unitPrice: 17500 },
    ],
    discount: 3000,
    tax: 0,
    serviceFee: 0,
  },
  {
    id: "r003",
    condition: "restoran",
    merchant: "WARUNG CONTOH 03",
    date: "2026-11-22",
    items: [
      { name: "NASI AYAM BAKAR", qty: 2, unitPrice: 28000 },
      { name: "ES TEH MANIS", qty: 2, unitPrice: 6000 },
    ],
    discount: 0,
    tax: 6800,
    serviceFee: 0,
  },
  {
    id: "r004",
    condition: "restoran_diskon_pajak",
    merchant: "KAFE CONTOH 04",
    date: "2026-11-23",
    items: [
      { name: "KOPI SUSU AREN", qty: 2, unitPrice: 24000 },
      { name: "CROISSANT", qty: 1, unitPrice: 26000 },
    ],
    discount: 5000,
    tax: 6900,
    serviceFee: 3500,
  },
  {
    id: "r005",
    condition: "ojek_online",
    merchant: "OJOL CONTOH 05",
    date: "2026-11-23",
    items: [
      { name: "PERJALANAN MOTOR", qty: 1, unitPrice: 18000 },
      { name: "BIAYA PLATFORM", qty: 1, unitPrice: 2000 },
    ],
    discount: 4000,
    tax: 0,
    serviceFee: 0,
  },
  {
    id: "r006",
    condition: "ojek_online_makanan",
    merchant: "PESAN ANTAR CONTOH 06",
    date: "2026-11-19",
    items: [
      { name: "BAKSO URAT", qty: 2, unitPrice: 22000 },
      { name: "ONGKIR", qty: 1, unitPrice: 9000 },
    ],
    discount: 8000,
    tax: 0,
    serviceFee: 3000,
  },
  {
    id: "r007",
    condition: "thermal_pudar",
    merchant: "APOTEK CONTOH 07",
    date: "2026-11-18",
    items: [
      { name: "VITAMIN C 500MG", qty: 1, unitPrice: 45000 },
      { name: "MASKER MEDIS", qty: 1, unitPrice: 25000 },
    ],
    discount: 0,
    tax: 0,
    serviceFee: 0,
  },
  {
    id: "r008",
    condition: "thermal_pudar",
    merchant: "MINIMART CONTOH 08",
    date: "2026-11-17",
    items: [
      { name: "KOPI KALENG", qty: 3, unitPrice: 8500 },
      { name: "KACANG ATOM", qty: 1, unitPrice: 11500 },
    ],
    discount: 0,
    tax: 0,
    serviceFee: 0,
  },
  {
    id: "r009",
    condition: "miring",
    merchant: "TOKO BUKU CONTOH 09",
    date: "2026-11-16",
    items: [
      { name: "BUKU TULIS A5", qty: 3, unitPrice: 12000 },
      { name: "PULPEN GEL", qty: 2, unitPrice: 7500 },
    ],
    discount: 0,
    tax: 0,
    serviceFee: 0,
  },
  {
    id: "r010",
    condition: "miring",
    merchant: "RESTO CONTOH 10",
    date: "2026-11-15",
    items: [
      { name: "SOTO BETAWI", qty: 1, unitPrice: 38000 },
      { name: "NASI PUTIH", qty: 1, unitPrice: 7000 },
      { name: "JERUK HANGAT", qty: 1, unitPrice: 9000 },
    ],
    discount: 0,
    tax: 5400,
    serviceFee: 0,
  },
  {
    id: "r011",
    condition: "kurang_cahaya",
    merchant: "MINIMART CONTOH 11",
    date: "2026-11-14",
    items: [
      { name: "DETERJEN CAIR", qty: 1, unitPrice: 29000 },
      { name: "SABUN MANDI", qty: 2, unitPrice: 14500 },
    ],
    discount: 2000,
    tax: 0,
    serviceFee: 0,
  },
  {
    id: "r012",
    condition: "kurang_cahaya",
    merchant: "WARUNG KOPI CONTOH 12",
    date: "2026-11-13",
    items: [
      { name: "AMERICANO", qty: 1, unitPrice: 22000 },
      { name: "PISANG GORENG", qty: 1, unitPrice: 15000 },
    ],
    discount: 0,
    tax: 3700,
    serviceFee: 0,
  },
  {
    id: "r013",
    condition: "banyak_item",
    merchant: "SUPERMARKET CONTOH 13",
    date: "2026-11-12",
    items: [
      { name: "BERAS 5KG", qty: 1, unitPrice: 72000 },
      { name: "TELUR AYAM 1KG", qty: 1, unitPrice: 28000 },
      { name: "TEMPE PAPAN", qty: 2, unitPrice: 5000 },
      { name: "TAHU PUTIH", qty: 2, unitPrice: 4500 },
      { name: "BAYAM IKAT", qty: 2, unitPrice: 4000 },
      { name: "TOMAT 500G", qty: 1, unitPrice: 8000 },
      { name: "BAWANG MERAH 250G", qty: 1, unitPrice: 12000 },
      { name: "KECAP MANIS", qty: 1, unitPrice: 16500 },
    ],
    discount: 5000,
    tax: 0,
    serviceFee: 0,
  },
  {
    id: "r014",
    condition: "banyak_item",
    merchant: "GROSIR CONTOH 14",
    date: "2026-11-11",
    items: [
      { name: "TEH CELUP", qty: 2, unitPrice: 9500 },
      { name: "KOPI BUBUK", qty: 1, unitPrice: 24000 },
      { name: "BISKUIT KALENG", qty: 1, unitPrice: 42000 },
      { name: "TISU WAJAH", qty: 3, unitPrice: 11000 },
      { name: "PASTA GIGI", qty: 2, unitPrice: 13500 },
      { name: "SIKAT GIGI", qty: 2, unitPrice: 9000 },
      { name: "SHAMPO BOTOL", qty: 1, unitPrice: 31000 },
    ],
    discount: 10000,
    tax: 0,
    serviceFee: 0,
  },
  {
    id: "r015",
    condition: "diskon_pajak",
    merchant: "BISTRO CONTOH 15",
    date: "2026-11-10",
    items: [
      { name: "PASTA CARBONARA", qty: 1, unitPrice: 55000 },
      { name: "PIZZA MARGHERITA", qty: 1, unitPrice: 78000 },
      { name: "ICED LEMON TEA", qty: 2, unitPrice: 18000 },
    ],
    discount: 15000,
    tax: 15400,
    serviceFee: 7700,
  },
  {
    id: "r016",
    condition: "minimarket",
    merchant: "MINIMART CONTOH 16",
    date: "2026-11-09",
    items: [
      { name: "ONIGIRI TUNA", qty: 2, unitPrice: 12500 },
      { name: "TEH HIJAU", qty: 1, unitPrice: 6500 },
    ],
    discount: 0,
    tax: 0,
    serviceFee: 0,
  },
  {
    id: "r017",
    condition: "restoran",
    merchant: "PADANG CONTOH 17",
    date: "2026-11-08",
    items: [
      { name: "NASI RENDANG", qty: 1, unitPrice: 27000 },
      { name: "AYAM POP", qty: 1, unitPrice: 22000 },
      { name: "TEH TAWAR", qty: 2, unitPrice: 2000 },
    ],
    discount: 0,
    tax: 5300,
    serviceFee: 0,
  },
  {
    id: "r018",
    condition: "ojek_online",
    merchant: "OJOL CONTOH 18",
    date: "2026-11-07",
    items: [
      { name: "PERJALANAN MOBIL", qty: 1, unitPrice: 42000 },
      { name: "TOL", qty: 1, unitPrice: 11000 },
    ],
    discount: 5000,
    tax: 0,
    serviceFee: 2000,
  },
  {
    id: "r019",
    condition: "thermal_pudar",
    merchant: "SPBU CONTOH 19",
    date: "2026-11-06",
    items: [{ name: "BBM PERTAMAX 5L", qty: 5, unitPrice: 12500 }],
    discount: 0,
    tax: 0,
    serviceFee: 0,
  },
  {
    id: "r020",
    condition: "miring",
    merchant: "BAKERY CONTOH 20",
    date: "2026-11-05",
    items: [
      { name: "ROTI COKLAT", qty: 3, unitPrice: 9000 },
      { name: "DONAT GLAZE", qty: 2, unitPrice: 8000 },
    ],
    discount: 0,
    tax: 0,
    serviceFee: 0,
  },
  {
    id: "r021",
    condition: "kurang_cahaya",
    merchant: "LAUNDRY CONTOH 21",
    date: "2026-11-04",
    items: [
      { name: "CUCI LIPAT 4KG", qty: 4, unitPrice: 7000 },
      { name: "PEWANGI EKSTRA", qty: 1, unitPrice: 3000 },
    ],
    discount: 0,
    tax: 0,
    serviceFee: 0,
  },
  {
    id: "r022",
    condition: "diskon_pajak",
    merchant: "RAMEN CONTOH 22",
    date: "2026-11-03",
    items: [
      { name: "SHOYU RAMEN", qty: 2, unitPrice: 48000 },
      { name: "GYOZA", qty: 1, unitPrice: 28000 },
    ],
    discount: 12000,
    tax: 11200,
    serviceFee: 5600,
  },
  {
    id: "r023",
    condition: "minimarket",
    merchant: "MINIMART CONTOH 23",
    date: "2026-11-02",
    items: [
      { name: "ES KRIM CONE", qty: 2, unitPrice: 7500 },
      { name: "CHIPS KENTANG", qty: 1, unitPrice: 14000 },
    ],
    discount: 2000,
    tax: 0,
    serviceFee: 0,
  },
  {
    id: "r024",
    condition: "banyak_item",
    merchant: "MART CONTOH 24",
    date: "2026-11-01",
    items: [
      { name: "APEL FUJI", qty: 2, unitPrice: 15000 },
      { name: "PISANG CAVENDISH", qty: 1, unitPrice: 21000 },
      { name: "YOGURT CUP", qty: 3, unitPrice: 8000 },
      { name: "OATMEAL 500G", qty: 1, unitPrice: 29000 },
      { name: "MADU BOTOL", qty: 1, unitPrice: 45000 },
      { name: "AIR KELAPA", qty: 2, unitPrice: 9500 },
      { name: "ROTI GANDUM", qty: 1, unitPrice: 18500 },
    ],
    discount: 7500,
    tax: 0,
    serviceFee: 0,
  },
  {
    id: "r025",
    condition: "restoran",
    merchant: "BAKMI CONTOH 25",
    date: "2026-11-23",
    items: [
      { name: "BAKMI AYAM", qty: 2, unitPrice: 26000 },
      { name: "PANGSIT GORENG", qty: 1, unitPrice: 16000 },
      { name: "ES JERUK", qty: 2, unitPrice: 8000 },
    ],
    discount: 0,
    tax: 8400,
    serviceFee: 0,
  },
];

async function renderReceipt(spec) {
  const itemsWithSubtotal = spec.items.map((item) => ({
    ...item,
    subtotal: Math.round(item.qty * item.unitPrice),
  }));
  const itemsSum = itemsWithSubtotal.reduce((acc, i) => acc + i.subtotal, 0);
  const total = itemsSum - spec.discount + spec.tax + spec.serviceFee;

  const lines = [
    spec.merchant,
    "ALAMAT: [DISAMARKAN]",
    `TGL   : ${toIndoDate(spec.date)}`,
    "--------------------------------",
    ...itemsWithSubtotal.map(
      (i) =>
        `${i.name.slice(0, 18).padEnd(18, " ")} ${String(i.qty).padStart(2, " ")}x ${formatRp(i.subtotal).padStart(8, " ")}`
    ),
    "--------------------------------",
  ];

  if (spec.discount > 0) {
    lines.push(`DISKON         : -Rp ${formatRp(spec.discount)}`);
  }
  if (spec.tax > 0) {
    lines.push(`PAJAK/PPN      :  Rp ${formatRp(spec.tax)}`);
  }
  if (spec.serviceFee > 0) {
    lines.push(`LAYANAN        :  Rp ${formatRp(spec.serviceFee)}`);
  }
  lines.push(`TOTAL          :  Rp ${formatRp(total)}`);

  const width = 620;
  const height = 140 + lines.length * 32;
  const isFaded = spec.condition === "thermal_pudar";
  const textColor = isFaded ? "#7a7a7a" : "#161616";
  const bgColor = isFaded ? "#efefef" : "#ffffff";

  const svgLines = lines
    .map(
      (line, idx) =>
        `<text x="36" y="${64 + idx * 32}" font-family="monospace" font-size="20" fill="${textColor}">${escapeXml(line)}</text>`
    )
    .join("");

  const svg = Buffer.from(
    `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg"><rect width="100%" height="100%" fill="${bgColor}"/>${svgLines}</svg>`
  );

  let pipeline = sharp(svg);
  if (isFaded) {
    pipeline = pipeline.blur(0.7);
  } else if (spec.condition === "miring") {
    pipeline = pipeline.rotate(4, { background: "#f4f4f4" });
  } else if (spec.condition === "kurang_cahaya") {
    pipeline = pipeline.modulate({ brightness: 0.45 });
  }

  const outDir = resolve(process.cwd(), "eval/receipts");
  mkdirSync(outDir, { recursive: true });
  const imagePath = `eval/receipts/${spec.id}.jpg`;
  await pipeline.jpeg({ quality: 82 }).toFile(resolve(process.cwd(), imagePath));

  return {
    id: spec.id,
    imagePath,
    condition: spec.condition,
    expected: {
      merchant: spec.merchant,
      date: spec.date,
      items: itemsWithSubtotal,
      discount: spec.discount,
      tax: spec.tax,
      serviceFee: spec.serviceFee,
      total,
    },
  };
}

async function main() {
  const entries = [];
  for (const spec of RECEIPT_SPECS) {
    entries.push(await renderReceipt(spec));
  }
  const jsonl = entries.map((e) => JSON.stringify(e)).join("\n") + "\n";
  writeFileSync(resolve(process.cwd(), "eval/receipts.jsonl"), jsonl, "utf8");
  console.log(`Generated ${entries.length} masked receipts in eval/receipts/`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
