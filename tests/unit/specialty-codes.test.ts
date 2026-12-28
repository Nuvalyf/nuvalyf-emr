import { describe, expect, it } from "vitest";
import { inRanges, specialtyRanges } from "@/features/clinical/specialty-codes";

describe("specialty ICD-10 ranges", () => {
  it("puts a cardiologist's chapter first", () => {
    const ranges = specialtyRanges("Cardiology");
    expect(inRanges("I10", ranges)).toBe(true);
    expect(inRanges("I25.1", ranges)).toBe(true);
    expect(inRanges("J06.9", ranges)).toBe(false);
  });

  it("matches free-text specialties on keywords", () => {
    expect(inRanges("L20.9", specialtyRanges("MD (Dermatology)"))).toBe(true);
    expect(inRanges("J02.9", specialtyRanges("ENT surgeon"))).toBe(true);
    expect(inRanges("H66.9", specialtyRanges("ent"))).toBe(true);
  });

  it("does not read ENT or dental into unrelated words", () => {
    expect(specialtyRanges("Senior Resident")).toEqual([]);
    expect(specialtyRanges("General medicine")).toEqual([]);
  });

  it("leaves the order alone with no or an unknown specialty", () => {
    expect(specialtyRanges(null)).toEqual([]);
    expect(specialtyRanges("")).toEqual([]);
    expect(inRanges("I10", [])).toBe(false);
  });

  it("handles letter-suffixed range ends such as O9A", () => {
    const ranges = specialtyRanges("Obstetrics & Gynaecology");
    expect(inRanges("O99.8", ranges)).toBe(true);
    expect(inRanges("N92.0", ranges)).toBe(true);
  });
});
