-- Hospital IPD and ER roles and permissions for clinics that already exist.
-- New clinics get them from lib/access/roles.ts at onboarding. Permissions
-- only take effect while the plan has the inpatient module.
INSERT INTO app.roles (clinic_id, key, name, description, is_system)
SELECT c.id, r.key, r.name, r.description, true
FROM platform.clinics c
CROSS JOIN (VALUES
  ('bed_manager', 'Bed Manager', 'Runs the bed board: allocation, reservations, transfers and blocked beds.'),
  ('insurance_officer', 'Insurance Desk', 'Eligibility, pre-auth, queries, discharge claims and settlements.'),
  ('housekeeping', 'Housekeeping', 'Cleaning tasks, maintenance tickets, linen and waste.'),
  ('ward_store', 'Ward Stores', 'Issues indents, receives stock, runs counts and crash carts.')
) AS r(key, name, description)
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO app.role_permissions (clinic_id, role_id, permission)
SELECT r.clinic_id, r.id, p.permission
FROM app.roles r
JOIN (VALUES
  ('clinic_admin', 'er:read'), ('clinic_admin', 'er:register'), ('clinic_admin', 'bed:manage'), ('clinic_admin', 'insurance:manage'),
  ('clinic_admin', 'wardstock:use'), ('clinic_admin', 'wardstock:manage'), ('clinic_admin', 'housekeeping:work'),
  ('clinic_admin', 'approval:decide'), ('clinic_admin', 'hospital:reports'),
  ('receptionist', 'er:read'), ('receptionist', 'er:register'), ('receptionist', 'bed:manage'),
  ('nurse', 'er:read'), ('nurse', 'er:register'), ('nurse', 'nursing:care'), ('nurse', 'wardstock:use'), ('nurse', 'housekeeping:work'),
  ('doctor', 'er:read'), ('doctor', 'er:treat'), ('doctor', 'order:write'), ('doctor', 'nursing:care'),
  ('pharmacist', 'wardstock:use'), ('pharmacist', 'wardstock:manage'),
  ('bed_manager', 'patient:read'), ('bed_manager', 'inpatient:read'), ('bed_manager', 'inpatient:admit'), ('bed_manager', 'bed:manage'),
  ('bed_manager', 'er:read'), ('bed_manager', 'housekeeping:work'),
  ('insurance_officer', 'patient:read'), ('insurance_officer', 'inpatient:read'), ('insurance_officer', 'insurance:manage'),
  ('housekeeping', 'housekeeping:work'),
  ('ward_store', 'wardstock:use'), ('ward_store', 'wardstock:manage')
) AS p(role_key, permission) ON p.role_key = r.key
WHERE r.is_system
ON CONFLICT DO NOTHING;
--> statement-breakpoint
-- Every existing bed gets its hospital details, occupied if someone is in it.
INSERT INTO app.bed_details (bed_id, clinic_id, status)
SELECT b.id, b.clinic_id,
  CASE WHEN NOT b.is_active THEN 'retired'
       WHEN EXISTS (SELECT 1 FROM app.bed_stays s WHERE s.bed_id = b.id AND s.ended_at IS NULL) THEN 'occupied'
       ELSE 'vacant_ready' END
FROM app.beds b
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO app.admission_details (admission_id, clinic_id, stage)
SELECT a.id, a.clinic_id, CASE WHEN a.status = 'admitted' THEN 'in_ward' ELSE 'discharged' END
FROM app.admissions a
ON CONFLICT DO NOTHING;
