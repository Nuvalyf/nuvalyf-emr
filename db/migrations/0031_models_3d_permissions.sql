-- 3D organ model permissions for clinics that already exist. New clinics get
-- them from lib/access/roles.ts at onboarding; they apply once the plan has
-- the models_3d module. A migration runs once, so a permission an admin
-- later removes is not granted again.
INSERT INTO app.role_permissions (clinic_id, role_id, permission)
SELECT r.clinic_id, r.id, p.permission
FROM app.roles r
JOIN (VALUES
  ('clinic_admin', 'model3d:read'),
  ('doctor', 'model3d:read'),
  ('doctor', 'model3d:write'),
  ('nurse', 'model3d:read'),
  ('nurse', 'model3d:write')
) AS p(role_key, permission) ON p.role_key = r.key
WHERE r.is_system
ON CONFLICT DO NOTHING;
