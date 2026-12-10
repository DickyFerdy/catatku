import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as dbModule from "@/db";
import { GET as getAccountsRoute } from "@/app/api/accounts/route";
import { POST as registerRoute } from "@/app/api/auth/register/route";
import { GET as getCategoriesRoute } from "@/app/api/categories/route";
import { POST as parseReceiptRoute } from "@/app/api/parse/receipt/route";
import { GET as getSummaryRoute } from "@/app/api/summary/route";
import { GET as getTransactionsRoute } from "@/app/api/transactions/route";
import { createSessionToken, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { MAX_RECEIPT_IMAGE_BYTES } from "@/lib/receipt/image";
import {
  deleteReceiptImage,
  readReceiptImage,
} from "@/lib/receipt/storage";

let sessionCookieValue = "";

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === SESSION_COOKIE_NAME && sessionCookieValue
        ? { value: sessionCookieValue }
        : undefined,
  }),
}));

function collectSourceFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir)) {
    const fullPath = join(dir, entry);
    const st = statSync(fullPath);
    if (st.isDirectory()) {
      results.push(...collectSourceFiles(fullPath));
    } else if (entry.endsWith(".ts") || entry.endsWith(".tsx")) {
      results.push(fullPath);
    }
  }
  return results;
}

describe("security review checks (auth, isolation, upload, logs)", () => {
  const cleanups: Array<() => void> = [];
  const origAllowRegistration = process.env.ALLOW_REGISTRATION;
  const origSessionSecret = process.env.SESSION_SECRET;

  beforeEach(() => {
    process.env.SESSION_SECRET =
      "catatku-test-secret-minimum-16-characters-long";
    sessionCookieValue = "";
  });

  afterEach(() => {
    process.env.ALLOW_REGISTRATION = origAllowRegistration;
    process.env.SESSION_SECRET = origSessionSecret;
    vi.restoreAllMocks();
    while (cleanups.length > 0) {
      cleanups.pop()?.();
    }
  });

  it("blocks registration with 403 when ALLOW_REGISTRATION=false", async () => {
    process.env.ALLOW_REGISTRATION = "false";
    const req = new Request("http://localhost/api/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "closed@example.com",
        password: "password123",
      }),
    });

    const res = await registerRoute(req);
    expect(res.status).toBe(403);
  });

  it("rejects oversized receipt upload (>5 MB) early with 413", async () => {
    const conn = dbModule.createDb(":memory:");
    migrate(conn.db, {
      migrationsFolder: resolve(process.cwd(), "src/db/migrations"),
    });
    cleanups.push(() => conn.sqlite.close());
    vi.spyOn(dbModule, "getDb").mockReturnValue(conn.db);

    sessionCookieValue = await createSessionToken("user-sec-1");

    const oversized = new Blob(
      [new Uint8Array(MAX_RECEIPT_IMAGE_BYTES + 1)],
      { type: "image/jpeg" }
    );
    const formData = new FormData();
    formData.append("file", oversized, "big.jpg");

    const req = new Request("http://localhost/api/parse/receipt", {
      method: "POST",
      body: formData,
    });

    const res = await parseReceiptRoute(req);
    expect(res.status).toBe(413);
  });

  it("sets Cache-Control: private, no-store on financial data GET endpoints", async () => {
    const conn = dbModule.createDb(":memory:");
    migrate(conn.db, {
      migrationsFolder: resolve(process.cwd(), "src/db/migrations"),
    });
    cleanups.push(() => conn.sqlite.close());
    vi.spyOn(dbModule, "getDb").mockReturnValue(conn.db);

    const regRes = await registerRoute(
      new Request("http://localhost/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: "headers@example.com",
          password: "password123",
        }),
      })
    );
    expect(regRes.status).toBe(201);
    const regData = (await regRes.json()) as { user: { id: string } };
    sessionCookieValue = await createSessionToken(regData.user.id);

    const responses = await Promise.all([
      getAccountsRoute(),
      getCategoriesRoute(),
      getTransactionsRoute(new Request("http://localhost/api/transactions")),
      getSummaryRoute(
        new Request("http://localhost/api/summary?month=2026-11")
      ),
    ]);

    for (const res of responses) {
      expect(res.status).toBe(200);
      expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    }
  });

  it("blocks path traversal on receipt storage read and delete", async () => {
    await expect(readReceiptImage("../app.db")).resolves.toBeNull();
    await expect(deleteReceiptImage("../app.db")).rejects.toThrow(
      "Path gambar struk tidak valid"
    );
  });

  it("contains no console logging of sensitive runtime data in src/", () => {
    const srcRoot = resolve(process.cwd(), "src");
    const files = collectSourceFiles(srcRoot);
    const offenders: string[] = [];

    for (const file of files) {
      const rel = relative(srcRoot, file).replace(/\\/g, "/");
      if (rel === "db/migrate.ts") continue;

      const content = readFileSync(file, "utf8");
      if (/\bconsole\.(log|info|warn|error|debug)\s*\(/.test(content)) {
        offenders.push(rel);
      }
    }

    expect(offenders).toEqual([]);
  });
});
