-- Only this migration may change the builtin Superadmin grants. Refinery runs
-- the trigger change and the data changes in the same transaction.
ALTER TABLE role_permissions DISABLE TRIGGER role_permissions_guard_superadmin;

WITH removed AS (
    DELETE FROM role_permissions WHERE action = 'roles:delegate'
    RETURNING role_id
), added AS (
    INSERT INTO role_permissions (role_id, action, scope)
    SELECT role_id, 'roles:edit_metadata',
           jsonb_build_object('kind', CASE builtin_key WHEN 'admin' THEN 'below_actor' ELSE 'all' END)
    FROM roles
    WHERE builtin_key IN ('admin', 'superadmin')
    RETURNING role_id
)
UPDATE roles SET last_updated = now()
WHERE role_id IN (SELECT role_id FROM removed UNION ALL SELECT role_id FROM added);

ALTER TABLE role_permissions ENABLE TRIGGER role_permissions_guard_superadmin;
