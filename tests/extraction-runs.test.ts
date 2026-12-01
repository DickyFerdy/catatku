import { resolve } from "node:path";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as dbModule from "@/db";
import { extractionRuns } from "@/db/schema";
import * as sessionModule from "@/lib/auth/session";
import { registerUser } from "@/lib/auth/service";
import * as parseChatModule from "@/lib/parsing/chat";
import { POST as parseChatPost } from "@/app/api/parse/chat/route";
import { POST as createTransactionPost } from "@/app/api/transactions/route";

describe("extraction_runs tracking (tokens, latency, user_edited)", () => {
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

  it("logs extraction_runs on /api/parse/chat and updates user_edited on save", async () => {
    vi.spyOn(sessionModule, "getSessionUserIdFromCookies").mockResolvedValue(
      userAId
    );
    vi.spyOn(parseChatModule, "parseChat").mockResolvedValue({
      drafts: [
        {
          amount: 35000,
          type: "expense",
          occurredAt: "2026-12-01T05:00:00.000Z",
          merchant: "Warteg",
          note: "makan siang",
          categoryId: null,
          categoryName: null,
          accountId: null,
          accountName: null,
          source: "chat",
          warnings: ["Sumber dana belum disebut."],
        },
      ],
      warnings: [],
      promptVersion: "parse-v1",
      usage: { inputTokens: 145, outputTokens: 52 },
      latencyMs: 312,
    });

    const parseRes = await parseChatPost(
      new Request("http://localhost/api/parse/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: "makan siang 35rb" }),
      })
    );
    expect(parseRes.status).toBe(200);
    const parseData = (await parseRes.json()) as { extractionRunId: string };
    expect(parseData.extractionRunId).toBeTruthy();

    const [runRow] = await db
      .select()
      .from(extractionRuns)
      .where(eq(extractionRuns.id, parseData.extractionRunId));

    expect(runRow).toMatchObject({
      userId: userAId,
      kind: "chat",
      strategy: "A",
      promptVersion: "parse-v1",
      inputTokens: 145,
      outputTokens: 52,
      latencyMs: 312,
      userEdited: 0,
    });
    expect(JSON.parse(runRow?.warningsJson ?? "[]")).toEqual([
      "Sumber dana belum disebut.",
    ]);

    // User B cannot update User A's extraction_run
    vi.spyOn(sessionModule, "getSessionUserIdFromCookies").mockResolvedValue(
      userBId
    );
    await createTransactionPost(
      new Request("http://localhost/api/transactions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          amount: 10000,
          type: "expense",
          occurredAt: "2026-12-01T05:00:00.000Z",
          source: "chat",
          extractionRunId: parseData.extractionRunId,
          userEdited: true,
        }),
      })
    );
    const [stillZero] = await db
      .select()
      .from(extractionRuns)
      .where(eq(extractionRuns.id, parseData.extractionRunId));
    expect(stillZero?.userEdited).toBe(0);

    // User A confirms with edits -> user_edited becomes 1
    vi.spyOn(sessionModule, "getSessionUserIdFromCookies").mockResolvedValue(
      userAId
    );
    const saveRes = await createTransactionPost(
      new Request("http://localhost/api/transactions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          amount: 40000,
          type: "expense",
          occurredAt: "2026-12-01T05:00:00.000Z",
          source: "chat",
          extractionRunId: parseData.extractionRunId,
          userEdited: true,
        }),
      })
    );
    expect(saveRes.status).toBe(201);

    const [updatedRun] = await db
      .select()
      .from(extractionRuns)
      .where(eq(extractionRuns.id, parseData.extractionRunId));
    expect(updatedRun?.userEdited).toBe(1);
  });
});
