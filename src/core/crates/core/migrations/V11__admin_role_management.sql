WITH changed AS (
    INSERT INTO role_permissions (role_id, action, scope)
    SELECT role_id, action, '{"kind":"below_actor"}'
    FROM roles
    CROSS JOIN (VALUES ('roles:create'), ('roles:edit'), ('roles:delete')) AS grants(action)
    WHERE builtin_key = 'admin'
    ON CONFLICT (role_id, action) DO UPDATE SET scope = EXCLUDED.scope
    WHERE role_permissions.scope <> EXCLUDED.scope
    RETURNING role_id
)
UPDATE roles SET last_updated = now()
WHERE role_id IN (SELECT role_id FROM changed);
