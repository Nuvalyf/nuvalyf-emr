// Phase 1 (Emergency): triage, re-triage, board tabs and vital-sign checks.
import { describe, expect, it } from "vitest";
import {
  abnormalVitals,
  assertTransition,
  ER_FLOW,
  erTab,
  impossibleVitals,
  isCriticalVitals,
  retriageDue,
  TransitionError,
  triageChangeNeedsReason,
  triageScale,
} from "@/features/hospital/hospital-rules";
import { DEFAULT_TRIAGE } from "@/features/hospital/lists";

const card = (over: Partial<{ status: string; zone: string | null; triageLevel: number | null; disposition: string | null }>) => ({ status: "triaged", zone: null, triageLevel: 3, disposition: null, ...over });

describe("triage", () => {
  it("needs a reason only when the priority is lowered", () => {
    expect(triageChangeNeedsReason(null, 5)).toBe(false);
    expect(triageChangeNeedsReason(3, 2)).toBe(false);
    expect(triageChangeNeedsReason(3, 3)).toBe(false);
    expect(triageChangeNeedsReason(2, 4)).toBe(true);
  });

  it("sets the re-triage time from the level's timer", () => {
    const at = new Date("2026-12-17T10:00:00Z");
    expect(retriageDue(1, at).toISOString()).toBe("2026-12-17T10:05:00.000Z");
    expect(retriageDue(3, at).toISOString()).toBe("2026-12-17T10:30:00.000Z");
    const custom = DEFAULT_TRIAGE.map((l) => (l.level === 3 ? { ...l, retriageMinutes: 45 } : l));
    expect(retriageDue(3, at, custom).toISOString()).toBe("2026-12-17T10:45:00.000Z");
  });

  it("falls back to the default scale when nothing is saved", () => {
    expect(triageScale(null)).toHaveLength(5);
  });
});

describe("ER board tabs", () => {
  it("puts untriaged arrivals in waiting", () => expect(erTab(card({ status: "arrived", triageLevel: null }))).toBe("waiting"));
  it("puts level 1 and the resus zone in resuscitation", () => {
    expect(erTab(card({ triageLevel: 1 }))).toBe("resuscitation");
    expect(erTab(card({ zone: "resuscitation", status: "in_bay" }))).toBe("resuscitation");
  });
  it("puts low priority without a zone in fast track", () => expect(erTab(card({ triageLevel: 5 }))).toBe("fast_track"));
  it("puts observation patients in observation", () => expect(erTab(card({ status: "observation" }))).toBe("observation"));
  it("puts an admit decision in awaiting bed", () => expect(erTab(card({ status: "disposition_decided", disposition: "admit" }))).toBe("awaiting_bed"));
  it("puts closed visits in left", () => {
    for (const status of ["admitted", "discharged", "referred", "to_ot", "deceased", "lama", "lwbs"]) expect(erTab(card({ status }))).toBe("left");
  });
  it("puts the rest in acute", () => expect(erTab(card({ triageLevel: 2, zone: "acute", status: "in_bay" }))).toBe("acute"));
});

describe("ER status flow", () => {
  it("allows the normal path", () => {
    expect(() => assertTransition(ER_FLOW, "arrived", "triaged")).not.toThrow();
    expect(() => assertTransition(ER_FLOW, "disposition_decided", "discharged")).not.toThrow();
  });
  it("refuses leaving without being seen once in a bay, and reopening a closed visit", () => {
    expect(() => assertTransition(ER_FLOW, "in_bay", "lwbs")).toThrow(TransitionError);
    expect(() => assertTransition(ER_FLOW, "discharged", "triaged")).toThrow(TransitionError);
  });
});

describe("vital signs", () => {
  it("rejects impossible values and diastolic above systolic", () => {
    expect(impossibleVitals({ pulse: 400 })[0]).toMatch(/Pulse 400 is not possible/);
    expect(impossibleVitals({ systolic: 80, diastolic: 90 })).toContain("Diastolic must be below systolic.");
    expect(impossibleVitals({ pulse: 80, spo2: 98 })).toEqual([]);
  });
  it("flags abnormal values for confirmation", () => {
    expect(abnormalVitals({ temperature: 39.5, pulse: 80 })).toEqual(["Temperature (°C) high (39.5)"]);
    expect(abnormalVitals({ spo2: 90 })).toEqual(["SpO2 low (90)"]);
    expect(abnormalVitals({ consciousness: "pain" })).toEqual(["Consciousness: pain"]);
    expect(abnormalVitals({ pulse: 80 }, { pulse: { high: 70 } })).toEqual(["Pulse high (80)"]);
  });
  it("marks life-threatening readings as critical", () => {
    expect(isCriticalVitals({ spo2: 85 })).toBe(true);
    expect(isCriticalVitals({ pulse: 150 })).toBe(true);
    expect(isCriticalVitals({ pulse: 125, spo2: 93 })).toBe(false);
  });
});
