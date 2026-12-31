# Test the 3D model features (no Docker, no PostgreSQL install)

Needs only **Node.js 22**. A private PostgreSQL 16 comes from npm
(`embedded-postgres`) and keeps its data in `.local-db/` in this folder.

```powershell
npm install
npm run local:demo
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

Demo data: 8 patients (P-000001 … P-000008); P-000001, P-000002, P-000004 and
P-000007 already have 3D points; today's queue has 3 patients and the doctor has an open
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

## Heart, Kidney, Eye, ENT and Ear charts (same viewer)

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
  renal vessels; views Kidneys / Left kidney cut / Right kidney cut / Bladder; a Male/Female toggle set
  from the patient's sex (prostate or female urethra); Left/Right per finding.
  The two cut views open a kidney along its calyces: cortex, pyramids, calyces,
  sinus fat and vessels, each markable.
- **Ear** (P-000002 Priya Sharma has a demo central perforation of the eardrum):
  right-ear coronal cutaway, middle and inner ear enlarged 1.5×; views Outer
  ear / Middle ear / Inner ear; Right ear / Left ear / Both ears per finding.
- Every model has a **Structures** list in the Layers tab: tick to show or
  hide, click a name to show only that structure and zoom to it.
- From the prototypes only what doctors need was kept; their patient pickers,
  coordinate grid, JSON side panel and demo-only buttons were left out.

- **Eye**: both eyes. **External / Inner anatomy / Globe** switch between the
  lids and what lies under them; **Right fundus** and **Left fundus** show disc,
  macula and vessels; **Right section** and **Left section** cut the eye down the
  middle. The side (OD / OS) comes from the eye you click.

## Dental chart (same viewer, one extra Dental tab)

Open P-000004 Meena Iyer → **Dentistry** (she has demo caries on tooth 36).

- **Adult / Mixed / Primary** teeth, chosen from the patient's age (under 6
  primary, under 13 mixed); **Upper arch / Lower arch / Roots / Root canals** views.
- **Gum opacity** opens at 0%, so the whole tooth and its root show. Raise it
  with the slider to see the gums; from 60% a click marks the gum. **Reset**
  returns to 0%. Opening a finding on the gum shows the gums again.
- The side panel has the same **Findings / Layers / Sections** as every other
  organ, plus one **Dental** tab (a red **!** on it means medical alerts exist):
  - **Medical alerts** (anticoagulants, diabetes …). Allergies come from the patient record.
  - **Tooth chart** (FDI numbers): click a number to turn the model to that tooth.
    Coloured dots show the kind of finding; an orange or red number is a gum
    pocket of 4 mm or more; a blue underline is a planned treatment.
  - **Treatment plan**: procedures per tooth or arch, Proposed / Planned / Completed.
  - **Gums**: six probing depths, bleeding, mobility and recession per tooth.
  - **X-rays**: images (JPG/PNG, 10 MB) per tooth. No DICOM.
- A tooth marked missing disappears from the model; an implant is drawn in its place.
- The Bite and Visits screens were taken out of the panel. Records saved with
  them stay in the patient's file; the PDF still prints the bite.
- The **PDF** and **JSON** contain all of it (the JSON lists images, not the files).

Everything is stored in the patient's points file (images beside it in
`<patientId>-images/`) and audited. Teeth, names and condition lists are in
`features/models3d/dental-anatomy.ts`, the rules in `dental-rules.ts`, the panel in
`DentalPanels.tsx`. The model file is generated by
`node scripts/models3d/build-dental-model.mjs`.

## Oncology, Hepatology, Infectious diseases, Pediatrics and Podiatry (same viewer, one extra Conditions tab)

Five models that also hold **conditions with their stages**. Toolbar,
findings, click-to-zoom, Layers, Sections, PDF and JSON are the same as everywhere.

| Tab | Conditions | Demo finding |
|-----|------------|--------------|
| Oncology | 24 cancers × 4 stages | P-000001 Arjun Kumar: tumour in the right lung |
| Hepatology | 21 liver and bile duct conditions × 4 stages | P-000004 Meena Iyer: gallstones |
| Infectious diseases | 17 infections × 4 steps | P-000002 Priya Sharma: pneumonia |
| Pediatrics | 21 childhood conditions × 4 pictures | P-000007 Karthik Raj (12 y): greenstick fracture |
| Podiatry | 30 foot and ankle conditions × 4 stages (the diabetic ulcer in 4 places) | P-000001 Arjun Kumar: infected ulcer under the left big toe |

- **Conditions** tab: search or pick a condition, then click its stages. **Cut
  open** cuts through the diseased area, **Healthy** goes back to the normal body.
  Below it: a short description, an explanation in plain words for the patient,
  and the source where there is one.
- **Mark a finding on this picture**: click the exact site. The condition list
  starts with the diagnoses of the picture on screen. Opening the finding later
  shows the same condition and stage again.
- The **PDF** prints the 3D view and, when a condition is on screen, its name,
  stage and plain-words explanation, labelled as an illustration.
- **Male / Female** is set from the patient's sex. A condition of the other sex
  (cervix, prostate …) switches the body.
- **Pediatrics** takes the body shape of the patient's recorded age, newborn to
  18 years (CDC median height). Points are stored in the model's own coordinates,
  so a finding stays on the same spot as the child grows; the millimetres shown are
  those of the child's body on the day of marking. No age recorded: 5 years.
- **Podiatry** shows one foot. **Left foot / Right foot** (top right) changes to the other
  one with the same condition, cut and view, mirrored; a finding is recorded on the foot
  shown, and opening it switches to that foot. The diagnosis offered first and the
  explanation for the patient are those of the stage on screen. "What usually helps" is
  listed below it and printed in the PDF.
- Left out from the prototypes: their patient pickers, JSON panels, markers of
  their own, and the growth percentile charts.
- Everything shown is illustrative and has not been reviewed by a clinician.

The profiles are in `features/models3d/condition-models.ts`, the wording and stages
in `features/models3d/condition-models/*.json`, the child's shape in
`child-shape.ts`, the panel in `ConditionsPanel.tsx`. Model file and JSON are written
together by `node scripts/models3d/build-condition-model.mjs <key> <source folder>`:
change them there, not by hand. Podiatry: `build-podiatry-model.mjs <source folder>`.

## Short prompt for a reviewer / AI assistant

> In this NuvaLyf EMR folder run `npm install` then `npm run local:demo` (Node 22 only,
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
