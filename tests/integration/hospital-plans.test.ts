// A hospital can buy only some modules: what a missing one would have done
// must not leave a patient, a bed or a bill waiting for nobody.
import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { withClinic, withPlatform, type Tx } from "@/lib/db";
import { admissionDetails, admissionPayments, approvals, bedDetails, clinics, dischargeClearances, erVisits, users, wardBatches } from "@/lib/db/schema";
import type { ModuleKey } from "@/lib/access/modules";
import { todayInTimeZone } from "@/lib/time";
import { createPlan } from "@/features/platform/plans.service";
import { registerPatient } from "@/features/patients/patients.service";
import { addCharge, admitPatient, admissionBill, assertBillOpen, recordAdmissionPayment, saveBedCategory } from "@/features/inpatient/inpatient.service";
import { saveBedWithDetails, saveLocation } from "@/features/hospital/setup.service";
import { admitFromRequest, bedBoardData, createAdmissionRequest, ensureDetailsForAdmission, reserveBed } from "@/features/hospital/requests.service";
import { finaliseBill, freezeBill, markLeft, orderDischarge, requestRefund, updateClearance } from "@/features/hospital/discharge.service";
import { decideDisposition, registerArrival, saveTriage } from "@/features/hospital/er.service";
import { receiveStock, reportDamage, saveItem } from "@/features/hospital/stock.service";
import { notify, setBedStatus } from "@/features/hospital/common.service";
import { requireApprovalRoute } from "@/features/hospital/approvals.service";
import { createTestClinic } from "./fixtures";

const today = todayInTimeZone("Asia/Kolkata");
let clinicId: string;
let actor: string;
let ward: string;
let category: string;
let n = 0;

const run = <T>(fn: (tx: Tx) => Promise<T>) => withClinic({ clinicId, userId: actor }, fn);
async function plan(...modules: ModuleKey[]) {
  await withPlatform(async (db) => {
    const p = await createPlan(db, { name: `Hospital plan ${Date.now()}-${n++}`, modules });
    await db.update(clinics).set({ planId: p.id }).where(eq(clinics.id, clinicId));
  });
}
const newBed = async (tx: Tx) => (await saveBedWithDetails(tx, clinicId, null, { categoryId: category, locationId: ward, code: `B-${n++}` })).id;
const newPatient = async (tx: Tx) => (await registerPatient(tx, clinicId, { firstName: `Patient${n++}`, lastName: "Test", sex: "male", statedAgeYears: 40, mobile: `98${String(10000000 + n * 7919).slice(0, 8)}` }, { likelyIds: [], actorId: actor, today })).id;
async function admitted(tx: Tx) {
  const bed = await newBed(tx);
  const a = await admitPatient(tx, clinicId, { patientId: await newPatient(tx), doctorId: actor, bedId: bed, reason: "Fever", admittedAt: new Date(Date.now() - 3_600_000) }, actor, today);
  await ensureDetailsForAdmission(tx, clinicId, a.id);
  await setBedStatus(tx, clinicId, bed, "occupied", actor);
  return { id: a.id, bed };
}
const bedStatus = async (tx: Tx, bed: string) => (await tx.select({ s: bedDetails.status }).from(bedDetails).where(eq(bedDetails.bedId, bed)))[0].s;

beforeAll(async () => {
  clinicId = (await createTestClinic("hms-plans")).clinicId;
  await withClinic({ clinicId }, async (tx) => {
    actor = (await tx.select({ id: users.id }).from(users).limit(1))[0].id;
    category = (await saveBedCategory(tx, clinicId, null, { name: "General", dailyRate: "1000" }))!.id;
    const place = async (kind: string, name: string, parentId: string | null, more = {}) => (await saveLocation(tx, clinicId, null, { kind, name, parentId, ...more } as Parameters<typeof saveLocation>[3])).id;
    ward = await place("ward", "Ward", await place("floor", "F1", await place("block", "A", await place("branch", "Main", null))), { wardType: "general", nurseStation: "S1" });
  });
});

/** Orders the discharge of an insured stay with medicines on the bill, pays too much, and sees the patient out. */
async function wholeDischarge(tx: Tx, id: string) {
  await tx.update(admissionDetails).set({ payerType: "insurance" }).where(eq(admissionDetails.admissionId, id));
  await addCharge(tx, clinicId, id, { kind: "pharmacy", description: "Medicines", quantity: 1, unitAmount: "100" }, actor);
  await orderDischarge(tx, clinicId, id, { type: "recovered", lamaFormSigned: false }, actor);
  return (await tx.select().from(dischargeClearances).where(eq(dischargeClearances.admissionId, id))).map((c) => c.department).sort();
}

describe("HMS Inpatient alone", () => {
  it("discharges without insurance or ward stock clearance, refunds at once, and frees the bed", async () => {
    await plan("hms_inpatient");
    await run(async (tx) => {
      const { id, bed } = await admitted(tx);
      expect(await wholeDischarge(tx, id)).toEqual(["billing", "doctor", "nursing"]);
      await freezeBill(tx, clinicId, id, actor, today);
      await expect(addCharge(tx, clinicId, id, { kind: "other", description: "Late", quantity: 1, unitAmount: "1" }, actor)).rejects.toThrow(/frozen/);
      const net = Number((await admissionBill(tx, id))!.totals.net);
      await recordAdmissionPayment(tx, clinicId, id, { kind: "payment", amount: String(net + 50), method: "cash", idempotencyKey: `pay-${id}` }, actor, today);
      const refund = await requestRefund(tx, clinicId, id, { amount: "50", method: "cash", reason: "Paid too much" }, actor);
      expect(refund.applied).toBe(true);
      expect(await tx.select().from(admissionPayments).where(and(eq(admissionPayments.admissionId, id), eq(admissionPayments.kind, "refund")))).toHaveLength(1);
      expect((await tx.select().from(approvals).where(eq(approvals.id, refund.id)))[0]).toMatchObject({ status: "approved", decidedBy: actor });
      await finaliseBill(tx, clinicId, id, actor);
      for (const department of ["doctor", "nursing"]) await updateClearance(tx, clinicId, id, { department, status: "not_needed" }, actor);
      await markLeft(tx, clinicId, id, { checklist: ["a", "b", "c"] }, actor);
      expect(await bedStatus(tx, bed)).toBe("vacant_ready");
    });
  });

  it("lets only staff who may change bills apply what an approver would have decided", () => {
    const session = (modules: string[], permissions: string[]) => ({ modules: new Set(modules), permissions: new Set(permissions) }) as unknown as Parameters<typeof requireApprovalRoute>[0];
    expect(() => requireApprovalRoute(session([], ["inpatient:bill"]), "inpatient:adjust")).toThrow(/cannot make this change/);
    expect(() => requireApprovalRoute(session([], ["inpatient:adjust"]), "inpatient:adjust")).not.toThrow();
    expect(() => requireApprovalRoute(session(["hms_approvals"], []), "inpatient:adjust")).not.toThrow();
  });
});

describe("with the other modules ticked", () => {
  it("waits for clearances, an approver and housekeeping", async () => {
    await plan("hms_inpatient", "hms_insurance", "hms_stock", "hms_approvals", "hms_housekeeping");
    await run(async (tx) => {
      const { id, bed } = await admitted(tx);
      expect(await wholeDischarge(tx, id)).toEqual(["billing", "doctor", "insurance", "nursing", "pharmacy"]);
      await recordAdmissionPayment(tx, clinicId, id, { kind: "advance", amount: "9000", method: "cash", idempotencyKey: `adv-${id}` }, actor, today);
      expect((await requestRefund(tx, clinicId, id, { amount: "50", method: "cash", reason: "Paid too much" }, actor)).applied).toBe(false);
      expect(await tx.select().from(admissionPayments).where(and(eq(admissionPayments.admissionId, id), eq(admissionPayments.kind, "refund")))).toHaveLength(0);
      const empty = await newBed(tx);
      await setBedStatus(tx, clinicId, empty, "cleaning", actor);
      expect(await bedStatus(tx, empty)).toBe("cleaning");
      expect(await bedStatus(tx, bed)).toBe("occupied");
    });
    // The plan drops the modules meanwhile: nothing stays stuck.
    await plan("hms_inpatient");
    await run(async (tx) => {
      const board = await bedBoardData(tx, clinicId, today);
      expect(board.some((b) => b.status === "cleaning")).toBe(false);
      expect(board.some((b) => b.status === "occupied" || b.status === "discharge_planned")).toBe(true);
    });
  });

  it("a request's patient waits to be received only when a bed board or nursing station can do it", async () => {
    for (const [modules, stage] of [[["hms_inpatient", "hms_requests"], "in_ward"], [["hms_inpatient", "hms_requests", "hms_nursing"], "awaiting_arrival"]] as [ModuleKey[], string][]) {
      await plan(...modules);
      await run(async (tx) => {
        const bed = await newBed(tx);
        const r = await createAdmissionRequest(tx, clinicId, { patientId: await newPatient(tx), admissionType: "emergency", reason: "Fever", doctorId: actor, speciality: "general_medicine", wardType: "general", priority: "urgent", needs: [], payerType: "self", submit: true } as Parameters<typeof createAdmissionRequest>[2], actor, today);
        expect((await reserveBed(tx, clinicId, r.id, { bedId: bed, overrideReason: "Only bed" }, actor, today)).reserved).toBe(true);
        const a = await admitFromRequest(tx, clinicId, r.id, { admittedAt: new Date(), consents: ["general"], deferredConsents: [], depositWaiverReason: "Emergency" } as unknown as Parameters<typeof admitFromRequest>[3], actor, today);
        expect((await tx.select({ s: admissionDetails.stage }).from(admissionDetails).where(eq(admissionDetails.admissionId, a.id)))[0].s).toBe(stage);
      });
    }
  });
});

describe("single modules", () => {
  it("Emergency alone cannot raise an admission request it has nowhere to send", async () => {
    await plan("hms_emergency");
    await run(async (tx) => {
      const v = await registerArrival(tx, clinicId, { unknown: true, sex: "male", arrivalMode: "walk_in", arrivedAt: new Date() }, actor, today);
      await saveTriage(tx, clinicId, v.id, { complaint: "Pain", level: 3, vitals: null, sendToResus: false }, actor);
      await expect(decideDisposition(tx, clinicId, v.id, { decision: "admit", diagnosis: "Fever", wardType: "general" }, actor, today)).rejects.toThrow(/not in this clinic's plan/);
      expect((await tx.select({ d: erVisits.disposition }).from(erVisits).where(eq(erVisits.id, v.id)))[0].d).toBeNull();
    });
  });

  it("Ward stock alone writes off damage at once", async () => {
    await plan("hms_stock");
    await run(async (tx) => {
      const item = await saveItem(tx, clinicId, { name: "Gloves", category: "consumable", unit: "pair", price: "10", chargeable: true, isControlled: false });
      await receiveStock(tx, clinicId, { itemId: (item as { id: string }).id, locationId: ward, batchNo: "G1", quantity: 10 }, actor, today);
      const [b] = await tx.select().from(wardBatches);
      expect((await reportDamage(tx, clinicId, { batchId: b.id, quantity: 4, reason: "damaged" }, actor)).applied).toBe(true);
      expect((await tx.select().from(wardBatches).where(eq(wardBatches.id, b.id)))[0].quantity).toBe(6);
    });
  });

  it("a clinic back on the CMS Inpatient is not locked out of a frozen bill", async () => {
    await plan("hms_inpatient");
    const id = await run(async (tx) => {
      const a = await admitted(tx);
      await orderDischarge(tx, clinicId, a.id, { type: "recovered", lamaFormSigned: false }, actor);
      await freezeBill(tx, clinicId, a.id, actor, today);
      await expect(assertBillOpen(tx, a.id)).rejects.toThrow(/frozen/);
      return a.id;
    });
    await plan("inpatient");
    await run(async (tx) => {
      await assertBillOpen(tx, id);
      await notify(tx, clinicId, { userId: actor, title: "Link off plan", href: "/housekeeping" });
    });
  });
});
