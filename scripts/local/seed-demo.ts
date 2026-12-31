// Demo data for local testing (run by `npm run local:demo`). Safe to run again:
// the clinic, staff and patients are created once; today's consultation is
// re-created each day so the doctor always has an open encounter to test.
//
// Uses the app's own services and database roles, so row-level security,
// encryption and audit rules apply exactly as in the app.
import { and, eq, inArray } from "drizzle-orm";
import { withClinic, withPlatform, withProvisioner } from "@/lib/db";
import { clinics, encounters, plans, users, visits } from "@/lib/db/schema";
import { hashPassword } from "@/lib/auth/passwords";
import { OFFERED_MODULE_KEYS } from "@/lib/access/modules";
import { todayInTimeZone } from "@/lib/time";
import { createPlan } from "@/features/platform/plans.service";
import { onboardClinic } from "@/features/platform/onboarding.service";
import { createStaff } from "@/features/staff/staff.service";
import { listPatientsPage, registerPatient, type PatientInput } from "@/features/patients/patients.service";
import { addWalkIn } from "@/features/scheduling/booking.service";
import { callPatient } from "@/features/clinical/encounters.service";
import { addPoint } from "@/features/models3d/point-rules";
import { changePoints } from "@/features/models3d/point-store.service";

export const DEMO = {
  clinicCode: "demo-clinic",
  clinicName: "Demo Clinic",
  timezone: "Asia/Kolkata",
  planName: "Demo plan (all modules)",
  admin: { email: "admin@demo.clinic", password: "DemoAdmin@2026" },
  doctor: { email: "doctor@demo.clinic", password: "DemoDoctor@2026" },
  nurse: { email: "nurse@demo.clinic", password: "DemoNurse@2026" },
  reception: { email: "reception@demo.clinic", password: "DemoFront@2026" },
};

const META = { ipAddress: "127.0.0.1", userAgent: "local-seed" };
const SEED_OPERATOR = "00000000-0000-4000-8000-0000000000aa";

const PATIENTS: PatientInput[] = [
  { firstName: "Arjun", lastName: "Kumar", sex: "male", statedAgeYears: 45, mobile: "9876500001", city: "Chennai" },
  { firstName: "Priya", lastName: "Sharma", sex: "female", statedAgeYears: 32, mobile: "9876500002", city: "Bengaluru" },
  { firstName: "Rahul", lastName: "Verma", sex: "male", statedAgeYears: 58, mobile: "9876500003", city: "Hyderabad" },
  { firstName: "Meena", lastName: "Iyer", sex: "female", statedAgeYears: 67, mobile: "9876500004", city: "Chennai" },
  { firstName: "Sanjay", lastName: "Patel", sex: "male", statedAgeYears: 29, mobile: "9876500005", city: "Ahmedabad" },
  { firstName: "Divya", lastName: "Nair", sex: "female", statedAgeYears: 41, mobile: "9876500006", city: "Kochi" },
  { firstName: "Karthik", lastName: "Raj", sex: "male", statedAgeYears: 12, mobile: "9876500007", city: "Madurai" },
  { firstName: "Fatima", lastName: "Khan", sex: "female", statedAgeYears: 36, mobile: "9876500008", city: "Mumbai" },
];

async function ensurePlan(): Promise<string> {
  return withPlatform(async (db) => {
    const [existing] = await db.select({ id: plans.id }).from(plans).where(eq(plans.name, DEMO.planName)).limit(1);
    if (existing) return existing.id;
    const plan = await createPlan(db, { name: DEMO.planName, description: "Created by npm run local:demo", modules: [...OFFERED_MODULE_KEYS] });
    console.log(`✓ Plan "${DEMO.planName}" with every module (3D models included)`);
    return plan.id;
  });
}

async function ensureClinic(planId: string): Promise<{ clinicId: string; created: boolean }> {
  const [existing] = await withPlatform((db) => db.select({ id: clinics.id }).from(clinics).where(eq(clinics.code, DEMO.clinicCode)).limit(1));
  if (existing) return { clinicId: existing.id, created: false };
  const result = await withProvisioner((tx) =>
    onboardClinic(
      tx,
      { name: DEMO.clinicName, code: DEMO.clinicCode, planId, timezone: DEMO.timezone, admin: { firstName: "Clinic", lastName: "Admin", email: DEMO.admin.email } },
      SEED_OPERATOR,
      META,
    ),
  );
  console.log(`✓ Clinic "${DEMO.clinicName}" (code ${DEMO.clinicCode})`);
  return { clinicId: result.clinicId, created: true };
}

async function main() {
  const planId = await ensurePlan();
  const { clinicId, created } = await ensureClinic(planId);
  const today = todayInTimeZone(DEMO.timezone);

  if (created) {
    await withClinic({ clinicId }, async (tx) => {
      const [admin] = await tx.select({ id: users.id }).from(users).where(eq(users.email, DEMO.admin.email)).limit(1);
      const staff = [
        { ...DEMO.doctor, input: { firstName: "Bharathi", lastName: "Ganesan", title: "Dr.", specialty: "General Medicine", registrationNumber: "TNMC-12345", registrationCouncil: "Tamil Nadu Medical Council", roleKeys: ["doctor"] } },
        { ...DEMO.nurse, input: { firstName: "Lakshmi", lastName: "Nurse", roleKeys: ["nurse"] } },
        { ...DEMO.reception, input: { firstName: "Ravi", lastName: "Frontdesk", roleKeys: ["receptionist"] } },
      ];
      for (const s of staff) await createStaff(tx, clinicId, { ...s.input, email: s.email }, admin.id);

      // Known passwords for testing, and no forced change at first sign-in.
      for (const s of [DEMO.admin, DEMO.doctor, DEMO.nurse, DEMO.reception]) {
        await tx
          .update(users)
          .set({ passwordHash: await hashPassword(s.password), mustChangePassword: false, emailVerifiedAt: new Date() })
          .where(eq(users.email, s.email));
      }

      for (const p of PATIENTS) await registerPatient(tx, clinicId, p, { likelyIds: [], actorId: admin.id, today });
    });
    console.log(`✓ Staff and ${PATIENTS.length} demo patients`);
  }

  // Today's consultation for the doctor, and two more patients waiting.
  const { doctorId, patientRows, encounterId } = await withClinic({ clinicId }, async (tx) => {
    const [doctor] = await tx.select({ id: users.id }).from(users).where(eq(users.email, DEMO.doctor.email)).limit(1);
    const { rows } = await listPatientsPage(tx, today, { limit: 50 });
    const [open] = await tx
      .select({ id: encounters.id })
      .from(encounters)
      .innerJoin(visits, eq(visits.id, encounters.visitId))
      .where(and(eq(visits.visitDate, today), eq(encounters.status, "open"), eq(encounters.doctorId, doctor.id)))
      .limit(1);
    if (open) return { doctorId: doctor.id, patientRows: rows, encounterId: open.id };

    const todays = await tx.select({ patientId: visits.patientId }).from(visits).where(eq(visits.visitDate, today));
    const busy = new Set(todays.map((v) => v.patientId));
    const free = rows.filter((r) => !busy.has(r.id));
    if (free.length === 0) return { doctorId: doctor.id, patientRows: rows, encounterId: null };
    const first = await addWalkIn(tx, clinicId, { patientId: free[0].id, doctorId: doctor.id }, doctor.id, today);
    const called = await callPatient(tx, clinicId, first.id, doctor.id, today);
    for (const p of free.slice(1, 3)) await addWalkIn(tx, clinicId, { patientId: p.id, doctorId: doctor.id }, doctor.id, today);
    return { doctorId: doctor.id, patientRows: rows, encounterId: called.encounterId };
  });

  // Four patients already have 3D model points, so the list shows both states.
  if (created) {
    const marks = [
      {
        idx: 0,
        modelKey: "heart" as const,
        condition: "Valve regurgitation",
        severity: "Moderate" as const,
        // A real point on the heart model (posterior mitral leaflet).
        position: { x: 0.67577, y: -0.44015, z: 0.00423 },
        meshName: "Posterior_leaflet_of_left_atrioventricular_valve",
        anatomy: {
          structure: "Posterior leaflet of left atrioventricular valve",
          side: "Midline" as const,
          region: "",
          regionKey: "",
          tissue: "Valves & papillary muscles",
          tissueKey: "valve",
          partKey: "Posterior_leaflet_of_left_atrioventricular_valve",
          onCutSurface: false,
          coordinatesMm: { x: 40.3, y: -26.2, z: 0.3 },
          normal: { x: 0.2156, y: 0.2802, z: 0.9354 },
        },
      },
      {
        idx: 1,
        modelKey: "nose-tongue" as const,
        condition: "Acute tonsillitis",
        severity: "Low" as const,
        // A real point on the ENT model (left palatine tonsil).
        position: { x: 0.02609, y: 1.55546, z: 0.03409 },
        meshName: "Palatine_tonsill001",
        anatomy: {
          structure: "Palatine tonsil",
          side: "Left" as const,
          region: "Throat & larynx",
          regionKey: "throat",
          tissue: "Mucosa, tongue & tonsils",
          tissueKey: "mucosa",
          partKey: "palatine_tonsil",
          onCutSurface: false,
          coordinatesMm: { x: 26.1, y: 1555.5, z: 34.1 },
          normal: { x: 0.1558, y: 0.0333, z: 0.9872 },
        },
      },
      {
        idx: 0,
        modelKey: "msk" as const,
        condition: "Sternal fracture",
        severity: "High" as const,
        // A real point on the musculoskeletal model (manubrium of sternum).
        position: { x: 0, y: 1.40588, z: 0.06537 },
        meshName: "B~Manubrium_of_sternum~M",
        anatomy: {
          structure: "Manubrium of sternum",
          side: "Midline" as const,
          region: "Thorax & abdomen",
          regionKey: "thorax_abdomen",
          tissue: "Bones",
          tissueKey: "bone",
          onCutSurface: false,
          coordinatesMm: { x: 0, y: 1405.9, z: 65.4 },
          normal: { x: 0.2014, y: 0.5196, z: 0.8303 },
        },
      },
      {
        idx: 0,
        modelKey: "kidney" as const,
        condition: "Renal calculus",
        severity: "Moderate" as const,
        // A real point on the kidney model (front of the left kidney).
        position: { x: 0.06118, y: 1.08033, z: 0.00197 },
        meshName: "Kidney_l",
        anatomy: {
          structure: "Kidney",
          side: "Left" as const,
          region: "",
          regionKey: "",
          tissue: "Kidneys",
          tissueKey: "kidney",
          partKey: "kidney",
          onCutSurface: false,
          coordinatesMm: { x: 61.2, y: 1080.3, z: 2.0 },
          normal: { x: 0.008, y: 0.0009, z: 1 },
        },
      },
      {
        idx: 0,
        modelKey: "oncology" as const,
        condition: "Adenocarcinoma",
        severity: "High" as const,
        // On the stage 2 tumour of the right lung.
        position: { x: -0.07115, y: 1.3535, z: 0.01554 },
        meshName: "lung_2_Spiculated_primary_tumour_R",
        anatomy: {
          structure: "Spiculated primary tumour",
          side: "Right" as const,
          region: "Lung: primary carcinoma · Stage 2",
          regionKey: "lung/2",
          tissue: "Disease",
          tissueKey: "disease",
          partKey: "disease_lung",
          onCutSurface: false,
          coordinatesMm: { x: -71.2, y: 1353.5, z: 15.5 },
          normal: { x: -0.643, y: 0.2263, z: 0.7317 },
        },
      },
      {
        idx: 1,
        modelKey: "infectious-diseases" as const,
        condition: "Community-acquired pneumonia",
        severity: "Moderate" as const,
        // On the inflamed lower lobe of the right lung.
        position: { x: -0.04992, y: 1.19639, z: -0.05409 },
        meshName: "pneumonia_2_Inferior_lobe_of_right_lung_R",
        anatomy: {
          structure: "Inferior lobe of right lung",
          side: "Right" as const,
          region: "Pneumonia · Step 2",
          regionKey: "pneumonia/2",
          tissue: "Lungs",
          tissueKey: "lung",
          partKey: "inferior_lobe_of_right_lung",
          onCutSurface: false,
          coordinatesMm: { x: -49.9, y: 1196.4, z: -54.1 },
          normal: { x: -0.5132, y: -0.2033, z: 0.8338 },
        },
      },
      {
        idx: 3,
        modelKey: "hepatology" as const,
        condition: "Gallstones without symptoms",
        severity: "Moderate" as const,
        // On the stones in the gallbladder.
        position: { x: -0.04594, y: 1.12485, z: 0.07465 },
        meshName: "gallstones_1_Gallstones",
        anatomy: {
          structure: "Gallstones",
          side: "Midline" as const,
          region: "Gallstones and blocked bile duct · Stage 1",
          regionKey: "gallstones/1",
          tissue: "Disease",
          tissueKey: "disease",
          partKey: "disease_gallstones",
          onCutSurface: false,
          coordinatesMm: { x: -45.9, y: 1124.9, z: 74.6 },
          normal: { x: 0.4945, y: -0.2294, z: 0.8384 },
        },
      },
      {
        idx: 6,
        modelKey: "pediatrics" as const,
        condition: "Greenstick fracture",
        severity: "Moderate" as const,
        // On the bent left radius; the millimetres are those of a 12-year-old body.
        position: { x: 0.25024, y: 0.99524, z: -0.01296 },
        meshName: "fracture_2_Radius_L",
        anatomy: {
          structure: "Radius",
          side: "Left" as const,
          region: "Broken forearm · Type 2",
          regionKey: "fracture/2",
          tissue: "Bones",
          tissueKey: "frame",
          partKey: "arm_bones",
          onCutSurface: false,
          coordinatesMm: { x: 225.2, y: 834.9, z: -11.7 },
          normal: { x: -0.1581, y: 0.0828, z: 0.9839 },
        },
      },
      {
        idx: 0,
        modelKey: "podiatry" as const,
        condition: "Infected diabetic foot ulcer, deep",
        severity: "High" as const,
        // On the edge of the wound under the left big-toe joint.
        position: { x: 0.06885, y: 0.00327, z: 0.07204 },
        meshName: "ulcer_3_Skin_L",
        anatomy: {
          structure: "Skin",
          side: "Left" as const,
          region: "Diabetic foot ulcer: under the big-toe joint · Stage 3",
          regionKey: "ulcer/3",
          tissue: "Skin",
          tissueKey: "skin",
          partKey: "skin",
          onCutSurface: false,
          coordinatesMm: { x: 68.9, y: 3.3, z: 72 },
          normal: { x: 0.1, y: -0.99, z: 0.1 },
        },
      },
      {
        idx: 1,
        modelKey: "ear" as const,
        condition: "Central perforation",
        severity: "Moderate" as const,
        // The centre of the eardrum on the ear model.
        position: { x: -0.0007, y: 0.000465, z: 0.000315 },
        meshName: "drum__Eardrum_pars_tensa_",
        anatomy: {
          structure: "Eardrum (pars tensa)",
          side: "Right" as const,
          region: "",
          regionKey: "",
          tissue: "Middle ear",
          tissueKey: "middle",
          partKey: "drum",
          onCutSurface: false,
          coordinatesMm: { x: 0.7, y: 0.5, z: -0.3 },
          normal: { x: 0.77, y: -0.4251, z: -0.4758 },
        },
      },
      {
        idx: 3,
        modelKey: "dentistry" as const,
        condition: "Dental caries (dentine)",
        severity: "High" as const,
        // The biting surface of the lower left first molar on the dental model.
        position: { x: 0.030112, y: -0.003212, z: 0.005449 },
        meshName: "adult_36_crown",
        anatomy: {
          structure: "Tooth 36 – lower first molar",
          side: "Left" as const,
          region: "Lower arch",
          regionKey: "lower",
          tissue: "Tooth crowns",
          tissueKey: "crown",
          partKey: "adult_36",
          onCutSurface: false,
          coordinatesMm: { x: 30.1, y: -3.2, z: 5.4 },
          normal: { x: 0.2697, y: 0.694, z: 0.6676 },
        },
      },
    ];
    for (const m of marks) {
      const p = patientRows[m.idx];
      if (!p) continue;
      await changePoints(clinicId, p.id, async (doc) => {
        const { doc: next } = addPoint(
          doc,
          { modelKey: m.modelKey, position: m.position, meshName: "meshName" in m ? (m.meshName ?? null) : null, anatomy: "anatomy" in m ? m.anatomy : null, condition: m.condition, severity: m.severity, status: "Active", notes: "Demo point" },
          { actorId: doctorId, at: new Date().toISOString(), patient: { name: p.name, mrn: p.mrn, age: p.age, sex: p.sex } },
        );
        return { doc: next, result: null };
      });
    }
    console.log("✓ 3D model points for 4 demo patients");
  }

  const waiting = await withClinic({ clinicId }, (tx) =>
    tx.select({ id: visits.id }).from(visits).where(and(eq(visits.visitDate, today), inArray(visits.status, ["waiting", "with_doctor"]))),
  );
  console.log(`✓ Today's queue: ${waiting.length} visit(s)${encounterId ? `; open consultation /encounters/${encounterId}` : ""}`);
  console.log(`
──────────────────────────────────────────────────────────────
 NuvaLyf local demo  →  http://localhost:3000/login
   Clinic code : ${DEMO.clinicCode}
   Doctor      : ${DEMO.doctor.email}  /  ${DEMO.doctor.password}
   Clinic admin: ${DEMO.admin.email}  /  ${DEMO.admin.password}
   Nurse       : ${DEMO.nurse.email}  /  ${DEMO.nurse.password}
   Front desk  : ${DEMO.reception.email}  /  ${DEMO.reception.password}
 Super Admin  →  http://localhost:3000/platform/login
   ${process.env.PLATFORM_ADMIN_EMAIL}  /  ${process.env.PLATFORM_ADMIN_PASSWORD}
──────────────────────────────────────────────────────────────`);
  process.exit(0);
}

main().catch((error) => {
  console.error("✗ Demo seed failed:", error);
  process.exit(1);
});
