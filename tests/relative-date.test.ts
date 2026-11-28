import { describe, expect, it, vi } from "vitest";
import { parseChat, type ParseChatDeps } from "@/lib/parsing/chat";
import { resolveRelativeJakartaDate } from "@/lib/parsing/date";

describe("resolveRelativeJakartaDate", () => {
  // 2026-11-28T05:00:00.000Z = Sabtu 28 Nov 2026 12:00 WIB
  const saturdayNoonWib = new Date("2026-11-28T05:00:00.000Z");

  it("resolves yesterday, days ago, and week/month offsets in Asia/Jakarta", () => {
    expect(resolveRelativeJakartaDate("hari ini", saturdayNoonWib)).toEqual({
      utcIso: saturdayNoonWib.toISOString(),
      resolved: true,
    });

    // Kemarin = Jumat 27 Nov 2026 12:00 WIB = 2026-11-27T05:00:00.000Z
    expect(resolveRelativeJakartaDate("kemarin", saturdayNoonWib)).toEqual({
      utcIso: "2026-11-27T05:00:00.000Z",
      resolved: true,
    });

    expect(resolveRelativeJakartaDate("kemarin lusa", saturdayNoonWib)).toEqual({
      utcIso: "2026-11-26T05:00:00.000Z",
      resolved: true,
    });

    expect(resolveRelativeJakartaDate("3 hari lalu", saturdayNoonWib)).toEqual({
      utcIso: "2026-11-25T05:00:00.000Z",
      resolved: true,
    });

    expect(resolveRelativeJakartaDate("minggu lalu", saturdayNoonWib)).toEqual({
      utcIso: "2026-11-21T05:00:00.000Z",
      resolved: true,
    });
  });

  it("resolves Indonesian weekday names relative to Asia/Jakarta", () => {
    // Dari Sabtu 28 Nov -> Senin lalu = 23 Nov 2026
    expect(resolveRelativeJakartaDate("Senin lalu", saturdayNoonWib)).toEqual({
      utcIso: "2026-11-23T05:00:00.000Z",
      resolved: true,
    });

    // Dari Sabtu 28 Nov -> Sabtu lalu = 21 Nov 2026 (7 hari ke belakang)
    expect(resolveRelativeJakartaDate("Sabtu lalu", saturdayNoonWib)).toEqual({
      utcIso: "2026-11-21T05:00:00.000Z",
      resolved: true,
    });
  });

  it("handles UTC vs Asia/Jakarta midnight boundary correctly", () => {
    // 2026-11-28T18:00:00.000Z = Minggu 29 Nov 2026 01:00 WIB!
    const earlySundayWib = new Date("2026-11-28T18:00:00.000Z");

    // "kemarin" dari 29 Nov 01:00 WIB harus 28 Nov WIB (bukan 27 Nov)
    expect(resolveRelativeJakartaDate("kemarin", earlySundayWib)).toEqual({
      utcIso: "2026-11-28T05:00:00.000Z",
      resolved: true,
    });
  });

  it("resolves day-of-month, dd/mm/yyyy, and flags unrecognized dates", () => {
    expect(resolveRelativeJakartaDate("tanggal 5", saturdayNoonWib)).toEqual({
      utcIso: "2026-11-05T05:00:00.000Z",
      resolved: true,
    });

    expect(resolveRelativeJakartaDate("27/11/2026", saturdayNoonWib)).toEqual({
      utcIso: "2026-11-27T05:00:00.000Z",
      resolved: true,
    });

    const invalid = resolveRelativeJakartaDate("kapan-kapan", saturdayNoonWib);
    expect(invalid.resolved).toBe(false);
    expect(invalid.utcIso).toBe(saturdayNoonWib.toISOString());
  });

  it("integrates with parseChat for relative dates", async () => {
    const deps: ParseChatDeps = {
      client: {
        models: {
          generateContent: vi.fn().mockResolvedValue({
            text: JSON.stringify({
              transactions: [
                {
                  amount: "50k",
                  type: "expense",
                  dateText: "kemarin",
                  note: "beli bensin",
                  categoryName: "Transport",
                  accountName: "Tunai",
                },
              ],
              warnings: [],
            }),
          }),
        },
      } as unknown as ParseChatDeps["client"],
    };

    const result = await parseChat(
      "kemarin beli bensin 50k cash",
      {
        now: saturdayNoonWib,
        accounts: [{ id: "a1", name: "Tunai", type: "cash" }],
        categories: [{ id: "c1", name: "Transport" }],
      },
      deps
    );

    expect(result.drafts[0]?.occurredAt).toBe("2026-11-27T05:00:00.000Z");
  });
});
