-- Doctors edit their own weekly hours and leave days ("My schedule"). New
-- clinics get this from lib/access/roles.ts at onboarding. The permission is
-- adjustable, so a Clinic Admin can take it away again in Roles & permissions;
-- a migration runs once, so it is not granted back after that.
INSERT INTO app.role_permissions (clinic_id, role_id, permission)
SELECT r.clinic_id, r.id, 'schedule:own'
FROM app.roles r
WHERE r.is_system AND r.key = 'doctor'
ON CONFLICT DO NOTHING;
