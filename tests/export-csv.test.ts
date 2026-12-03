import { resolve } from "node:path";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as dbModule from "@/db";
import * as sessionModule from "@/lib/auth/session";
import { registerUser } from "@/lib/auth/service";
import { escapeCsvCell } from "@/lib/export/csv";
import {
  listAccounts,
  listCategories,
} from "@/lib/queries/accounts-categories";
import { createTransaction } from "@/lib/queries/transactions";
import { GET as exportCsvGet } from "@/app/api/export.csv/route";

describe("GET /api/export.csv", () => {
  const cleanups: Array<() => void> = [];
  let db: dbModule.AppDatabase;
  let userAId: string;
  let userBId: string;

  beforeEach(async () => {
    const conn = dbModule.createDb(":memory:");
    migrate(conn.db, {
      migrationsFolder: resolve(process.cwd(), "src/db/migrations"),
    });
    cleanups.push(() => conn.sqlite.close());
    db = conn.db;
    vi.spyOn(dbModule, "getDb").mockReturnValue(db);

    const regA = await registerUser(db, {
      email: "a@example.com",
      password: "password123",
    });
    const regB = await registerUser(db, {
      email: "b@example.com",
      password: "password123",
    });
    if (!regA.ok || !regB.ok) throw new Error("Failed to seed users");
    userAId = regA.user.id;
    userBId = regB.user.id;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    while (cleanups.length > 0) {
      cleanups.pop()?.();
    }
  });

  it("escapes CSV cells and neutralizes formula injection", () => {
    expect(escapeCsvCell('Warung "Mbak", Enak')).toBe('"Warung ""Mbak"", Enak"');
    expect(escapeCsvCell("=SUM(A1:A2)")).toBe("'=SUM(A1:A2)");
    expect(escapeCsvCell("+123")).toBe("'+123");
    expect(escapeCsvCell(35000, false)).toBe("35000");
  });

  it("returns 401 without session and 400 for invalid date filter", async () => {
    vi.spyOn(sessionModule, "getSessionUserIdFromCookies").mockResolvedValue(
      null
    );
    expect(
      (await exportCsvGet(new Request("http://localhost/api/export.csv")))
        .status
    ).toBe(401);

    vi.spyOn(sessionModule, "getSessionUserIdFromCookies").mockResolvedValue(
      userAId
    );
    expect(
      (
        await exportCsvGet(
          new Request("http://localhost/api/export.csv?from=not-a-date")
        )
      ).status
    ).toBe(400);
  });

  it("exports filtered transactions as CSV and isolates users", async () => {
    const [accA] = await listAccounts(db, userAId);
    const [catA] = await listCategories(db, userAId);

    await createTransaction(db, userAId, {
      amount: 35000,
      type: "expense",
      occurredAt: "2026-12-01T12:00",
      merchant: 'Warteg "Bahari", Jaya',
      note: "=cmd|test",
      accountId: accA?.id,
      categoryId: catA?.id,
      source: "manual",
    });

    await createTransaction(db, userAId, {
      amount: 50000,
      type: "expense",
      occurredAt: "2026-12-05T12:00",
      merchant: "Di Luar Rentang",
      source: "manual",
    });

    await createTransaction(db, userBId, {
      amount: 999000,
      type: "expense",
      occurredAt: "2026-12-01T12:00",
      merchant: "Milik User B",
      source: "manual",
    });

    vi.spyOn(sessionModule, "getSessionUserIdFromCookies").mockResolvedValue(
      userAId
    );

    const res = await exportCsvGet(
      new Request(
        "http://localhost/api/export.csv?from=2026-12-01&to=2026-12-02"
      )
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/csv");
    expect(res.headers.get("content-disposition")).toContain(
      "catatku-transaksi-2026-12-01-sd-2026-12-02.csv"
    );

    const text = await res.text();
    const lines = text.split("\r\n");
    expect(lines).toHaveLength(2);
    expect(lines[0]).toBe(
      "tanggal_wib,tipe,nominal_rp,kategori,sumber_dana,toko,catatan,sumber"
    );
    expect(lines[1]).toContain("35000");
    expect(lines[1]).toContain('"Warteg ""Bahari"", Jaya"');
    expect(lines[1]).toContain("'=cmd|test");
    expect(text).not.toContain("Di Luar Rentang");
    expect(text).not.toContain("Milik User B");
  });
});
