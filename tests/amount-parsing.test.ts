import { describe, expect, it } from "vitest";
import { normalizeIndonesianAmount } from "@/lib/parsing/amount";

describe("normalizeIndonesianAmount", () => {
  it("normalizes numbers and standard Rupiah strings", () => {
    expect(normalizeIndonesianAmount(35000)).toBe(35000);
    expect(normalizeIndonesianAmount(35000.4)).toBe(35000);
    expect(normalizeIndonesianAmount("35000")).toBe(35000);
    expect(normalizeIndonesianAmount("35.000")).toBe(35000);
    expect(normalizeIndonesianAmount("Rp 35.000")).toBe(35000);
    expect(normalizeIndonesianAmount("Rp35.000,-")).toBe(35000);
    expect(normalizeIndonesianAmount("IDR 150.000")).toBe(150000);
    expect(normalizeIndonesianAmount("1.250.000")).toBe(1250000);
  });

  it("normalizes Indonesian shorthand suffixes (rb, k, jt, juta)", () => {
    expect(normalizeIndonesianAmount("35rb")).toBe(35000);
    expect(normalizeIndonesianAmount("35 rb")).toBe(35000);
    expect(normalizeIndonesianAmount("35k")).toBe(35000);
    expect(normalizeIndonesianAmount("35K")).toBe(35000);
    expect(normalizeIndonesianAmount("1,5rb")).toBe(1500);
    expect(normalizeIndonesianAmount("2,5jt")).toBe(2500000);
    expect(normalizeIndonesianAmount("2.5 jt")).toBe(2500000);
    expect(normalizeIndonesianAmount("2,5 juta")).toBe(2500000);
    expect(normalizeIndonesianAmount("1,2 miliar")).toBe(1200000000);
  });

  it("normalizes Indonesian number words (kata bilangan)", () => {
    expect(normalizeIndonesianAmount("seribu")).toBe(1000);
    expect(normalizeIndonesianAmount("sejuta")).toBe(1000000);
    expect(normalizeIndonesianAmount("dua puluh ribu")).toBe(20000);
    expect(normalizeIndonesianAmount("dua puluh lima ribu")).toBe(25000);
    expect(normalizeIndonesianAmount("seratus lima puluh ribu")).toBe(150000);
    expect(normalizeIndonesianAmount("dua belas ribu")).toBe(12000);
    expect(normalizeIndonesianAmount("setengah juta")).toBe(500000);
    expect(normalizeIndonesianAmount("dua setengah juta")).toBe(2500000);
    expect(
      normalizeIndonesianAmount("satu juta lima ratus ribu rupiah")
    ).toBe(1500000);
  });

  it("returns null for invalid, empty, or negative inputs", () => {
    expect(normalizeIndonesianAmount(null)).toBeNull();
    expect(normalizeIndonesianAmount(undefined)).toBeNull();
    expect(normalizeIndonesianAmount("")).toBeNull();
    expect(normalizeIndonesianAmount("   ")).toBeNull();
    expect(normalizeIndonesianAmount(-5000)).toBeNull();
    expect(normalizeIndonesianAmount("-5000")).toBeNull();
    expect(normalizeIndonesianAmount("makan siang")).toBeNull();
    expect(normalizeIndonesianAmount(Number.NaN)).toBeNull();
  });
});
