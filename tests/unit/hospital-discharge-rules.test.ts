import { describe, expect, it } from "vitest";
import { assertTransition, clearanceDepartments, roomRentTax, STAGE_FLOW, TRANSFER_FLOW, TransitionError } from "@/features/hospital/hospital-rules";

const GST = { enabled: true, thresholdPerDay: 500_000, ratePercent: 5 };

describe("room-rent GST", () => {
  it("charges 5% on non-ICU room rent above the daily limit", () => {
    expect(roomRentTax([{ dailyRate: 600_000, amount: 1_200_000, isCriticalCare: false }], GST)).toBe(60_000);
  });
  it("does not charge at or below the limit", () => {
    expect(roomRentTax([{ dailyRate: 500_000, amount: 1_000_000, isCriticalCare: false }], GST)).toBe(0);
  });
  it("excludes ICU beds", () => {
    expect(roomRentTax([{ dailyRate: 900_000, amount: 900_000, isCriticalCare: true }], GST)).toBe(0);
  });
  it("adds up only the stays that qualify", () => {
    expect(
      roomRentTax(
        [
          { dailyRate: 150_000, amount: 150_000, isCriticalCare: false },
          { dailyRate: 800_000, amount: 1_600_000, isCriticalCare: false },
          { dailyRate: 900_000, amount: 900_000, isCriticalCare: true },
        ],
        GST,
      ),
    ).toBe(80_000);
  });
  it("is off when the hospital turns it off", () => {
    expect(roomRentTax([{ dailyRate: 600_000, amount: 600_000, isCriticalCare: false }], { ...GST, enabled: false })).toBe(0);
  });
});

describe("discharge clearances", () => {
  it("always needs doctor, nursing and billing", () => {
    expect(clearanceDepartments({ payerType: "self", hasPharmacy: false, hasLab: false })).toEqual(["doctor", "nursing", "billing"]);
  });
  it("adds pharmacy, lab and insurance when they apply", () => {
    expect(clearanceDepartments({ payerType: "insurance", hasPharmacy: true, hasLab: true }).sort()).toEqual(["billing", "doctor", "insurance", "lab", "nursing", "pharmacy"]);
  });
});

describe("stay and transfer flows", () => {
  const ok = (map: Record<string, readonly string[]>, a: string, b: string) => () => assertTransition(map, a, b, "x");
  it("orders a discharge from the ward or a plan, and leaves only once ordered", () => {
    expect(ok(STAGE_FLOW, "in_ward", "discharge_ordered")).not.toThrow();
    expect(ok(STAGE_FLOW, "discharge_planned", "discharge_ordered")).not.toThrow();
    expect(ok(STAGE_FLOW, "in_ward", "discharged")).toThrow(TransitionError);
    expect(ok(STAGE_FLOW, "discharge_ordered", "discharged")).not.toThrow();
    expect(ok(STAGE_FLOW, "discharged", "closed")).not.toThrow();
  });
  it("moves a transfer through bed, handover, transit and acceptance", () => {
    expect(ok(TRANSFER_FLOW, "requested", "bed_reserved")).not.toThrow();
    expect(ok(TRANSFER_FLOW, "bed_reserved", "ready_to_move")).not.toThrow();
    expect(ok(TRANSFER_FLOW, "ready_to_move", "in_transit")).not.toThrow();
    expect(ok(TRANSFER_FLOW, "in_transit", "completed")).not.toThrow();
    expect(ok(TRANSFER_FLOW, "in_transit", "cancelled")).toThrow(TransitionError);
    expect(ok(TRANSFER_FLOW, "requested", "sent_out")).not.toThrow();
    expect(ok(TRANSFER_FLOW, "sent_out", "completed")).not.toThrow();
  });
});
