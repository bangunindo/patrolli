-- Orders administrative protection for users and roles; higher values mean greater protection.
-- Permission scopes use these levels to constrain management and role assignment.
-- Levels grant no actions and do not make roles inherit permissions.
CREATE TABLE administration_levels
(
    level_id   UUID PRIMARY KEY,
    name       TEXT NOT NULL UNIQUE CHECK (btrim(name) <> ''),
    sort_order INTEGER NOT NULL UNIQUE CHECK (sort_order >= 0)
);

CREATE TABLE roles
(
    role_id                 UUID PRIMARY KEY,
    builtin_key             TEXT UNIQUE CHECK (builtin_key IN ('member', 'operator', 'admin', 'superadmin')),
    name                    TEXT NOT NULL UNIQUE CHECK (btrim(name) <> ''),
    administration_level_id UUID NOT NULL REFERENCES administration_levels (level_id) ON DELETE RESTRICT,
    last_updated            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE role_permissions
(
    role_id UUID NOT NULL REFERENCES roles (role_id) ON DELETE CASCADE,
    action  TEXT NOT NULL CHECK (btrim(action) <> ''),
    scope   JSONB NOT NULL CHECK (
        jsonb_typeof(scope) = 'object'
        AND scope ? 'kind'
        AND jsonb_typeof(scope->'kind') = 'string'
        AND btrim(scope->>'kind') <> ''
    ),
    PRIMARY KEY (role_id, action)
);

INSERT INTO administration_levels (level_id, name, sort_order)
VALUES (patrolli_uuidv7(), 'Standard', 0),
       (patrolli_uuidv7(), 'Protected', 100);

INSERT INTO roles (role_id, builtin_key, name, administration_level_id)
SELECT patrolli_uuidv7(), defaults.builtin_key, defaults.name, levels.level_id
FROM (VALUES
    ('member', 'Member', 'Standard'),
    ('operator', 'Operator', 'Standard'),
    ('admin', 'Admin', 'Protected'),
    ('superadmin', 'Superadmin', 'Protected')
) AS defaults(builtin_key, name, level_name)
JOIN administration_levels levels ON levels.name = defaults.level_name;

INSERT INTO role_permissions (role_id, action, scope)
SELECT r.role_id, defaults.action,
       CASE defaults.scope
           WHEN 'below_level' THEN
               jsonb_build_object('kind', 'below_level', 'level_id', levels.level_id)
           WHEN 'at_or_below_level' THEN
               jsonb_build_object('kind', 'at_or_below_level', 'level_id', levels.level_id)
           WHEN 'role_assignment' THEN
               jsonb_build_object(
                   'kind', 'role_assignment',
                   'target', jsonb_build_object('kind', 'below_level', 'level_id', levels.level_id),
                   'destination', jsonb_build_object('kind', 'at_or_below_level', 'level_id', levels.level_id)
               )
           ELSE jsonb_build_object('kind', defaults.scope)
       END
FROM roles r
JOIN (VALUES
    ('config:view', 'all', ARRAY['member', 'operator', 'admin', 'superadmin']),
    ('config:create', 'all', ARRAY['operator', 'admin', 'superadmin']),
    ('config:edit', 'all', ARRAY['operator', 'admin', 'superadmin']),
    ('config:delete', 'all', ARRAY['operator', 'admin', 'superadmin']),
    ('config:capture', 'all', ARRAY['member', 'operator', 'admin', 'superadmin']),
    ('pipelines:create', 'all', ARRAY['operator', 'admin', 'superadmin']),
    ('pipelines:view', 'all', ARRAY['admin', 'superadmin']),
    ('pipelines:edit', 'all', ARRAY['admin', 'superadmin']),
    ('pipelines:operate', 'all', ARRAY['admin', 'superadmin']),
    ('pipelines:delete', 'all', ARRAY['admin', 'superadmin']),
    ('pipelines:manage_hosts_sinks', 'all', ARRAY['admin', 'superadmin']),
    ('pipelines:invite', 'all', ARRAY['admin', 'superadmin']),
    ('pipelines:manage_invitations', 'all', ARRAY['admin', 'superadmin']),
    ('pipelines:transfer_ownership', 'all', ARRAY['admin', 'superadmin']),
    ('pipelines:preview_draft', 'all', ARRAY['admin', 'superadmin']),
    ('pipelines:capture', 'all', ARRAY['admin', 'superadmin']),
    ('users:view', 'all', ARRAY['member', 'operator', 'admin', 'superadmin']),
    ('users:view_email', 'self', ARRAY['member', 'operator']),
    ('users:view_email', 'all', ARRAY['admin', 'superadmin']),
    ('users:edit_self', 'self', ARRAY['member', 'operator', 'admin', 'superadmin']),
    ('users:change_own_password', 'self', ARRAY['member', 'operator', 'admin', 'superadmin']),
    ('users:create', 'all', ARRAY['admin', 'superadmin']),
    ('users:edit', 'below_level', ARRAY['admin']),
    ('users:edit', 'all', ARRAY['superadmin']),
    ('users:reset_password', 'below_level', ARRAY['admin']),
    ('users:reset_password', 'all', ARRAY['superadmin']),
    ('users:set_status', 'below_level', ARRAY['admin']),
    ('users:set_status', 'all', ARRAY['superadmin']),
    ('users:manage_sso', 'below_level', ARRAY['admin']),
    ('users:manage_sso', 'all', ARRAY['superadmin']),
    ('users:delete', 'below_level', ARRAY['admin']),
    ('users:delete', 'all', ARRAY['superadmin']),
    ('users:assign_role', 'role_assignment', ARRAY['admin']),
    ('users:assign_role', 'all', ARRAY['superadmin']),
    ('roles:view', 'all', ARRAY['admin', 'superadmin']),
    ('roles:create', 'at_or_below_level', ARRAY['admin']),
    ('roles:create', 'all', ARRAY['superadmin']),
    ('roles:delegate', 'all', ARRAY['admin', 'superadmin']),
    ('roles:edit', 'all', ARRAY['superadmin']),
    ('roles:delete', 'all', ARRAY['superadmin'])
) AS defaults(action, scope, role_keys) ON r.builtin_key = ANY(defaults.role_keys)
CROSS JOIN administration_levels levels
WHERE levels.name = 'Protected';

ALTER TABLE users ADD COLUMN role_id UUID;
UPDATE users SET role_id = (SELECT role_id FROM roles WHERE builtin_key = 'superadmin');
ALTER TABLE users
    ALTER COLUMN role_id SET NOT NULL,
    ADD CONSTRAINT users_role_id_fkey FOREIGN KEY (role_id) REFERENCES roles (role_id) ON DELETE RESTRICT;
CREATE INDEX users_role_status_idx ON users (role_id, adm_status);

CREATE TABLE pipeline_user_roles
(
    pipeline_id  UUID NOT NULL REFERENCES pipelines (pipeline_id) ON DELETE CASCADE,
    user_id      UUID NOT NULL REFERENCES users (user_id) ON DELETE CASCADE,
    role         TEXT NOT NULL CHECK (role IN ('editor', 'viewer')),
    last_updated TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (pipeline_id, user_id)
);
CREATE INDEX pipeline_user_roles_user_idx ON pipeline_user_roles (user_id, pipeline_id);

CREATE FUNCTION guard_builtin_role()
    RETURNS TRIGGER AS
$$
BEGIN
    IF TG_OP = 'DELETE' THEN
        IF OLD.builtin_key IS NOT NULL THEN
            RAISE EXCEPTION 'builtin roles cannot be deleted' USING ERRCODE = 'restrict_violation';
        END IF;
        RETURN OLD;
    END IF;

    IF OLD.role_id IS DISTINCT FROM NEW.role_id
        OR OLD.builtin_key IS DISTINCT FROM NEW.builtin_key THEN
        RAISE EXCEPTION 'role identity cannot be changed' USING ERRCODE = 'restrict_violation';
    END IF;

    IF OLD.builtin_key = 'superadmin'
        AND OLD.administration_level_id IS DISTINCT FROM NEW.administration_level_id THEN
        RAISE EXCEPTION 'builtin superadmin administration level cannot be changed' USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER roles_guard_builtin
    BEFORE UPDATE OR DELETE ON roles
    FOR EACH ROW EXECUTE FUNCTION guard_builtin_role();

CREATE FUNCTION guard_administration_level()
    RETURNS TRIGGER AS
$$
BEGIN
    IF OLD.level_id IS DISTINCT FROM NEW.level_id THEN
        RAISE EXCEPTION 'administration level identity cannot be changed' USING ERRCODE = 'restrict_violation';
    END IF;
    -- A shared level must not weaken builtin Superadmin indirectly.
    IF OLD.sort_order IS DISTINCT FROM NEW.sort_order
        AND EXISTS (SELECT 1 FROM roles
                    WHERE builtin_key = 'superadmin' AND administration_level_id = OLD.level_id) THEN
        RAISE EXCEPTION 'builtin superadmin level ordering cannot be changed' USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER administration_levels_guard
    BEFORE UPDATE ON administration_levels
    FOR EACH ROW EXECUTE FUNCTION guard_administration_level();

CREATE FUNCTION guard_superadmin_permissions()
    RETURNS TRIGGER AS
$$
DECLARE
    old_role_id UUID;
    new_role_id UUID;
BEGIN
    IF TG_OP IN ('UPDATE', 'DELETE') THEN
        old_role_id := OLD.role_id;
    END IF;
    IF TG_OP IN ('INSERT', 'UPDATE') THEN
        new_role_id := NEW.role_id;
    END IF;
    IF EXISTS (SELECT 1 FROM roles
               WHERE builtin_key = 'superadmin' AND role_id IN (old_role_id, new_role_id)) THEN
        RAISE EXCEPTION 'builtin superadmin permissions cannot be changed' USING ERRCODE = 'restrict_violation';
    END IF;
    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER role_permissions_guard_superadmin
    BEFORE INSERT OR UPDATE OR DELETE ON role_permissions
    FOR EACH ROW EXECUTE FUNCTION guard_superadmin_permissions();
