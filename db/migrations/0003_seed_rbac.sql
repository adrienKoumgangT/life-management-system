INSERT INTO core.role (name, description) VALUES
  ('owner',      'Full control of the workspace'),
  ('admin',      'Manage members and data, cannot delete the workspace'),
  ('member',     'Read and write data'),
  ('viewer',     'Read-only'),
  ('accountant', 'Read-only finance access plus export');

INSERT INTO core.role_permission (role, permission)
SELECT 'owner', p FROM unnest(ARRAY[
  'core:workspace:read','core:workspace:update','core:workspace:delete',
  'core:member:read','core:member:invite','core:member:manage',
  'core:audit:read','core:token:manage','core:file:read','core:file:write',
  'finance:account:read','finance:account:write','finance:transaction:read','finance:transaction:write',
  'finance:import:run','finance:budget:write','finance:report:read','finance:export:run']) AS p;

INSERT INTO core.role_permission (role, permission)
SELECT 'admin', permission FROM core.role_permission
WHERE role = 'owner' AND permission <> 'core:workspace:delete';

INSERT INTO core.role_permission (role, permission)
SELECT 'member', p FROM unnest(ARRAY[
  'core:workspace:read','core:member:read','core:token:manage','core:file:read','core:file:write',
  'finance:account:read','finance:account:write','finance:transaction:read','finance:transaction:write',
  'finance:import:run','finance:budget:write','finance:report:read']) AS p;

INSERT INTO core.role_permission (role, permission)
SELECT 'viewer', p FROM unnest(ARRAY[
  'core:workspace:read','core:member:read','core:file:read',
  'finance:account:read','finance:transaction:read','finance:report:read']) AS p;

INSERT INTO core.role_permission (role, permission)
SELECT 'accountant', p FROM unnest(ARRAY[
  'core:workspace:read','core:file:read',
  'finance:account:read','finance:transaction:read','finance:report:read','finance:export:run']) AS p;
