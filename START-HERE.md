# NuvaLyf EMR — run, review and change it locally

Needs only **Node.js 22** (https://nodejs.org). No Docker, no PostgreSQL install.
Do not share this copy outside the team.

## 1. Run it

Open a terminal (VS Code: Terminal → New Terminal) in this folder:

```
npm install
npm run local
```

The first start takes 1–2 minutes. It:
- creates your own `.env` with fresh random secrets (yours only, don't send it to anyone),
- starts a private database in `.local-db/`,
- opens the app at **http://localhost:3000**.

The database starts empty: no clinic, staff or patients. To load demo data (clinic,
staff, 8 patients, today's queue), use `npm run local:demo` instead.

Keep the terminal open. **Ctrl+C** stops everything. To start over from empty:
`npm run local:reset` and then `npm run local`.

## 2. Sign in

**Empty start:** sign in as the Super Admin (below). Create a plan first (**Plans → New
plan**, tick the modules the clinic needs, e.g. 3D models), then **Clinics → New clinic**
with that plan. The clinic admin's temporary password is shown once; they add the doctors
and other staff.

**Demo data only** (`npm run local:demo`): http://localhost:3000/login, clinic code **demo-clinic**

| Role         | Email                 | Password        |
|--------------|-----------------------|-----------------|
| Doctor       | doctor@demo.clinic    | DemoDoctor@2026 |
| Clinic admin | admin@demo.clinic     | DemoAdmin@2026  |
| Nurse        | nurse@demo.clinic     | DemoNurse@2026  |
| Front desk   | reception@demo.clinic | DemoFront@2026  |

Super Admin: http://localhost:3000/platform/login with `PLATFORM_ADMIN_EMAIL` /
`PLATFORM_ADMIN_PASSWORD` from your generated `.env`.

## 3. What to review

Uses the demo data (`npm run local:demo`).

See **TEST-3D-FEATURE.md**. In short:
1. Doctor → Today → open the consultation → **OPEN 3D MODEL TAB** (above Vitals).
2. Sidebar **3D models** → patient table (PID, name, has-3D-model indicator, open button).
3. A patient → **Musculoskeletal**, **Heart**, **Kidney & urinary tract**, **ENT (nose & throat)**
   and **Ear** tabs (the Eye is hidden until its new model arrives): the same
   viewer everywhere (rotate/pan/mark, layers, sections, mark a finding, click a finding
   to zoom to it, **Download PDF report**).

Main files for the 3D work:
- `app/(clinic)/models-3d/[patientId]/AnatomyWorkspace.tsx`: panel and controls (all organs)
- `app/(clinic)/models-3d/[patientId]/anatomy-engine.ts`: 3D scene, picking, zoom (all organs)
- `features/models3d/organ-profiles.ts`: one profile per organ (mesh names, layers, regions,
  units, condition lists). **To add a new organ model, add its GLB and a profile here.**
- `features/models3d/specialty-profiles.ts`: hematology, rheumatology and immunology
- `app/(clinic)/models-3d/[patientId]/LayersPanel.tsx`, `features/models3d/structure-search.ts`, `visibility.ts`: Layers tab, search and Invert
- `features/models3d/dental-anatomy.ts`, `dental-rules.ts`, `dental.actions.ts` and
  `app/(clinic)/models-3d/[patientId]/DentalPanels.tsx`: the dental chart
- `features/models3d/msk-anatomy.ts`: musculoskeletal regions, tissues, condition lists
- `app/(clinic)/models-3d/[patientId]/pdf/route.ts` and `lib/pdf/model-findings-pdf.ts`: PDF report
- `app/(clinic)/models-3d/page.tsx`: patient table
- `scripts/local/`: the no-Docker launcher and demo data

Checks before sending changes back: `npm run typecheck`, `npm run lint`, `npm test`.

## 4. Sending changes back (no GitHub)

Send back a zip **without** `node_modules`, `.next`, `.local-db`, `data` and `.env`,
plus a short note listing which files you changed and why. The receiver can compare
folders (VS Code: right-click a file → "Select for Compare") before copying your changes in.

## If it does not start

- Old database still running (Windows): `taskkill /IM postgres.exe /F`, then `npm run local:reset`, `npm run local`.
- Port 3000 busy: close the other app using it.
- Anything else: copy the `--- PostgreSQL log ---` block or the red ✗ line from the terminal.
