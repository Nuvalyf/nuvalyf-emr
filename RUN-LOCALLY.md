# Run NuvaLyf locally (VS Code)

**No Docker or PostgreSQL?** Just run `npm install` then `npm run local`.
It starts a bundled, empty database and the app. For a demo clinic with sample
patients, run `npm run local:demo` instead (logins in `TEST-3D-FEATURE.md`).

Needs Node.js 22 and Docker Desktop (for the database). The `.env` in this
folder is ready for local use, with fresh random secrets.

Run these in the VS Code terminal (PowerShell), from this folder.

1. Install packages:

   ```powershell
   npm install
   ```

2. Start Postgres (local, no TLS). The password must match `POSTGRES_PASSWORD` in `.env`:

   ```powershell
   $pw = (Select-String -Path .env -Pattern '^POSTGRES_PASSWORD=(.*)$').Matches[0].Groups[1].Value
   docker run -d --name nuvalyf-db -e POSTGRES_PASSWORD=$pw -e POSTGRES_DB=medflow -p 127.0.0.1:5432:5432 -v nuvalyf_local_db:/var/lib/postgresql/data postgres:16-alpine
   ```

   Later sessions only need `docker start nuvalyf-db`.

3. Create the roles, tables and security policies, then the first Super Admin
   (from `PLATFORM_ADMIN_EMAIL` / `PLATFORM_ADMIN_PASSWORD` in `.env`):

   ```powershell
   npm run db:migrate
   npm run db:create-platform-admin
   ```

4. Start the app:

   ```powershell
   npm run dev
   ```

## Trying the 3D model module

1. Open http://localhost:3000/platform/login and sign in as the Super Admin.
2. **Plans**: tick **3D organ models** on a plan. **Clinics → New clinic**: onboard a
   clinic on that plan. Note the clinic admin's temporary password.
3. At http://localhost:3000/login, sign in as the clinic admin, add a Doctor under
   **Staff**, sign in as the doctor, register a patient.
4. Open **3D models** in the sidebar (or **3D model** on the patient's record).

Organ models go in `public/3d-models/organs/<organ-key>/model.glb`
(`msk`, `heart`, `dentistry`, `ear`, `nose-tongue`, `kidney`). Until a model is there, its
tab says "not delivered yet" and points cannot be placed.

Patient points are saved to `data/3d-model-points/<clinicId>/<patientId>.json`.
