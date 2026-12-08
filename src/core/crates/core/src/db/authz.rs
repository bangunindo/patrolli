// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

//! Read adapters only. A statement gives a coherent permission snapshot, not a
//! check/write lock. Mutation callers must acquire their operation's locks before
//! loading authority and keep them through commit. Never cache this across requests.

use std::collections::BTreeMap;

use anyhow::{Context, Result, anyhow};
use deadpool_postgres::GenericClient;
use serde_json::Value;
use uuid::Uuid;

use crate::authz::{Actor, AdministrationLevels, LevelDefinition, Role, RoleDefinition};

#[derive(Debug)]
pub struct AuthorizationSnapshot {
    actor: Actor,
    roles: BTreeMap<Uuid, Role>,
    levels: AdministrationLevels,
}

impl AuthorizationSnapshot {
    pub fn actor(&self) -> &Actor {
        &self.actor
    }

    pub fn role(&self, role_id: Uuid) -> Option<&Role> {
        self.roles.get(&role_id)
    }

    pub fn validate_role(&self, definition: RoleDefinition) -> Result<Role, crate::authz::Error> {
        Role::validate(definition, &self.levels)
    }
}

/// Loads the enabled local caller and any explicitly requested target/destination
/// roles from one statement snapshot. Missing or disabled callers return `None`;
/// malformed definitions are errors. A missing requested role is absent in `role`.
/// Reuse on a transaction for writes; this does not establish that transaction's locks.
pub async fn load_authorization(
    client: &impl GenericClient,
    user_id: Uuid,
    role_ids: &[Uuid],
) -> Result<Option<AuthorizationSnapshot>> {
    let row = client
        .query_opt(
            r#"
            SELECT u.role_id,
                   (SELECT jsonb_agg(jsonb_build_object(
                       'level_id', level_id, 'sort_order', sort_order
                   )) FROM administration_levels) AS levels,
                   (SELECT jsonb_agg(jsonb_build_object(
                       'role_id', r.role_id,
                       'builtin_key', r.builtin_key,
                       'administration_level_id', r.administration_level_id,
                       'permissions', COALESCE((
                           SELECT jsonb_agg(jsonb_build_object('action', p.action, 'scope', p.scope))
                           FROM role_permissions p WHERE p.role_id = r.role_id
                       ), '[]'::jsonb)
                   )) FROM roles r
                    WHERE r.role_id = u.role_id OR r.role_id = ANY($2::uuid[])) AS roles
            FROM users u WHERE u.user_id = $1 AND u.adm_status = 1
            "#,
            &[&user_id, &role_ids],
        )
        .await
        .context("load authorization snapshot")?;
    let Some(row) = row else {
        return Ok(None);
    };
    let levels: Value = row
        .try_get("levels")
        .context("read administration levels")?;
    let definitions: Vec<LevelDefinition> =
        serde_json::from_value(levels).context("parse administration levels")?;
    let levels = AdministrationLevels::new(definitions)?;
    let definitions: Value = row.try_get("roles").context("read role definitions")?;
    let definitions: Vec<RoleDefinition> =
        serde_json::from_value(definitions).context("parse role definitions")?;
    let mut roles = BTreeMap::new();
    for definition in definitions {
        let role = Role::validate(definition, &levels).context("validate role definition")?;
        roles.insert(role.role_id(), role);
    }
    let actor_role_id: Uuid = row.try_get("role_id").context("read caller role")?;
    let role = roles
        .get(&actor_role_id)
        .ok_or_else(|| anyhow!("caller role is missing"))?
        .clone();
    let actor = Actor::new(user_id, true, role)?;
    Ok(Some(AuthorizationSnapshot {
        actor,
        roles,
        levels,
    }))
}
