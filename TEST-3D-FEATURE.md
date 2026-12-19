# Test the 3D model features (no Docker, no PostgreSQL install)

Needs only **Node.js 22**. A private PostgreSQL 16 comes from npm
(`embedded-postgres`) and keeps its data in `.local-db/` in this folder.

```powershell
npm install
npm run local
```

First start takes about a minute (database + 2.5 lakh medicine list). Leave the
terminal open; **Ctrl+C** stops the app and the database. Start over with
`npm run local:reset`.

## Credentials

Clinic sign-in: http://localhost:3000/login — clinic code **demo-clinic**

| Role         | Email                  | Password          |
|--------------|------------------------|-------------------|
| Doctor       | doctor@demo.clinic     | DemoDoctor@2026   |
| Clinic admin | admin@demo.clinic      | DemoAdmin@2026    |
| Nurse        | nurse@demo.clinic      | DemoNurse@2026    |
| Front desk   | reception@demo.clinic  | DemoFront@2026    |

Super Admin: http://localhost:3000/platform/login — `PLATFORM_ADMIN_EMAIL` /
`PLATFORM_ADMIN_PASSWORD` from `.env`.

Demo data: 8 patients (P-000001 … P-000008); P-000001 and P-000004 already
have 3D points; today's queue has 3 patients and the doctor has an open
consultation with P-000001 (re-created on each day you start).

## What to check

1. Sign in as the doctor → **Today/Queue** → open Arjun Kumar's consultation.
   Above **Vitals** there is the **OPEN 3D MODEL TAB** button → it opens
   `/models-3d/<that patient>`.
2. Sidebar **3D models** → table of all patients: **PID**, **Patient name**,
   **3D model** indicator (● Has 3D model with point count / ○ No 3D model),
   last 3D update, and **Open / Create 3D model** button.
3. Tabs **All / Has 3D model / No 3D model**, search by name, phone or PID.
4. Mark a point on a patient without a model, go back: they move to "Has 3D model".

## 3D chart (Musculoskeletal shown; Heart and ENT work the same way)

Open any patient → **Open 3D model** → **Musculoskeletal** tab.

- **Rotate / Pan / Mark** tools, **Reset**, **Skeletal / Muscular / Both**,
  view presets (Anterior, Posterior, Left, Right, Superior, Face), auto-rotate.
- Hover shows the structure name, region, tissue and position in mm.
- **Mark** → click the exact site → choose the condition (list for that
  structure and region), severity, notes → **Save finding**.
- **Click a finding on the right, or its numbered marker on the model → the
  camera zooms to that exact point.** If needed it shows that structure, turns
  off a cross-section that hides it, and hides layers covering it (a message
  says what changed).
- **Layers** tab: visible tissue, muscle opacity, visible regions, left/right.
- **Sections** tab: sagittal, coronal and axial cuts with slider, flip and
  centre. Points can be marked on the cut surface.
- **Download PDF report**: clinic letterhead, patient, a picture of the
  current 3D view with numbered markers, and every finding (structure, side,
  region, tissue, position, severity, status, notes, who recorded it and when).
- **JSON**: the raw points file.

There is no patient picker: the chart always belongs to the patient whose page
is open. Findings are saved per patient on the server and audited.

## Heart, Kidney, ENT and Ear charts (same viewer)

The **Heart**, **Kidney & urinary tract**, **ENT (nose & throat)** and **Ear**
tabs use exactly the same viewer,
toolbar, findings panel, click-to-zoom, PDF and JSON as Musculoskeletal. Only
the model-specific parts differ:

- **Heart** (P-000001 Arjun Kumar has a demo finding on the mitral valve):
  layers Chambers / Valves & papillary muscles / Coronary arteries / Cardiac
  veins / Great vessels, a **Wall opacity** slider (below 60% you can see and
  mark structures inside the heart), Inferior view, cardiology condition lists
  (e.g. valve stenosis/regurgitation, coronary stenosis, aneurysm).
- **ENT** (P-000002 Priya Sharma has a demo finding on the left tonsil):
  layers Bones / Cartilage / Mucosa, tongue & tonsils / Pharyngeal muscles,
  regions Nose & sinuses / Throat & larynx, left/right, condition list per
  structure from the ENT prototype (e.g. deviated septum, tonsillitis).
- **Kidney & urinary tract** (P-000001 Arjun Kumar has a demo renal calculus on
  the left kidney): kidneys, collecting system, ureters, adrenals, bladder and
  renal vessels; views Kidneys / Kidney cut / Bladder; a Male/Female toggle set
  from the patient's sex (prostate or female urethra); Left/Right per finding.
- **Ear** (P-000002 Priya Sharma has a demo central perforation of the eardrum):
  right-ear coronal cutaway, middle and inner ear enlarged 1.5×; views Outer
  ear / Middle ear / Inner ear; Right ear / Left ear / Both ears per finding.
- Every model has a **Structures** list in the Layers tab: tick to show or
  hide, click a name to show only that structure and zoom to it.
- From the prototypes only what doctors need was kept; their patient pickers,
  coordinate grid, JSON side panel and demo-only buttons were left out.

The **Eye** is hidden everywhere (tab, list, marking, PDF) until the new eye
model arrives; its settings stay in `features/models3d/organ-profiles.ts` and it
comes back by adding the file and listing `eye` in `SHOWN_ORGAN_KEYS`
(`features/models3d/organ-catalog.ts`).

**Dentistry** has no model file yet: its tab says so, still lists
saved findings and produces the PDF. Add `public/3d-models/organs/<key>/model.glb`
and a profile in `features/models3d/organ-profiles.ts` to enable it.

## Short prompt for a reviewer / AI assistant

> In this NuvaLyf EMR folder run `npm install` then `npm run local` (Node 22 only,
> no Docker). Sign in at http://localhost:3000/login with clinic code `demo-clinic`,
> `doctor@demo.clinic` / `DemoDoctor@2026`. Open today's consultation and confirm the
> "OPEN 3D MODEL TAB" button above Vitals opens that patient's 3D page. Then open
> "3D models" in the sidebar and confirm the patient table (PID, name, has-3D-model
> indicator, open button), the All/Has/No 3D model tabs and search. Review the changes in
> `app/(clinic)/encounters/[id]/page.tsx`, `app/(clinic)/models-3d/page.tsx`,
> `features/models3d/point-store.service.ts` (`summarizeClinicPoints`),
> `features/patients/patients.service.ts` (`listPatientsPage`) and `scripts/local/`.
> Then open a patient's Musculoskeletal, Heart and ENT tabs and confirm they share one
> viewer (`AnatomyWorkspace.tsx`, `anatomy-engine.ts`, `features/models3d/organ-profiles.ts`):
> mark a finding, click it to zoom to the exact point, and download the PDF report.
