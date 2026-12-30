// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

//! Read adapters only. A statement gives a coherent permission snapshot, not a
//! check/write lock. Security-sensitive mutations need their own transactional
//! safeguards; ordinary operations may use a check-once snapshot. Never cache this
//! across requests.

use std::collections::BTreeMap;

use anyhow::{Context, Result, anyhow};
use deadpool_postgres::tokio_postgres::{GenericClient, types::Type};
use serde_json::Value;
use uuid::Uuid;

use crate::authz::{Actor, AdministrationLevels, LevelDefinition, Role, RoleDefinition};
use crate::db::schema::AdmStatus;

#[derive(Debug)]
pub enum AccountAuthorization {
    NotFound,
    Disabled,
    Enabled(Box<AuthorizationSnapshot>),
}

#[derive(Debug)]
pub struct AuthorizationSnapshot {
    pub username: String,
    pub has_local_password: bool,
    pub allow_sso: bool,
    pub oidc_subject: Option<String>,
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

/// Loads the current account and its role, plus any requested target/destination roles.
/// Missing and disabled accounts have distinct outcomes; malformed definitions return
/// errors. Missing requested roles are absent from the snapshot's role lookup.
/// This function does not acquire locks for subsequent mutations.
pub async fn load_authorization(
    client: &impl GenericClient,
    user_id: Uuid,
    role_ids: &[Uuid],
) -> Result<AccountAuthorization> {
    let row = client
        .query_typed_opt(
            r#"
            SELECT u.username, u.adm_status, u.allow_sso, u.oidc_subject, u.role_id,
                   u.password_hash IS NOT NULL AS has_local_password,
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
            FROM users u WHERE u.user_id = $1
            "#,
            &[(&user_id, Type::UUID), (&role_ids, Type::UUID_ARRAY)],
        )
        .await
        .context("load authorization snapshot")?;
    let Some(row) = row else {
        return Ok(AccountAuthorization::NotFound);
    };
    let status: i16 = row.try_get("adm_status").context("read account status")?;
    if status != AdmStatus::Enabled as i16 {
        return Ok(AccountAuthorization::Disabled);
    }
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
    Ok(AccountAuthorization::Enabled(Box::new(
        AuthorizationSnapshot {
            username: row.try_get("username").context("read current username")?,
            has_local_password: row
                .try_get("has_local_password")
                .context("read password presence")?,
            allow_sso: row.try_get("allow_sso").context("read sso eligibility")?,
            oidc_subject: row.try_get("oidc_subject").context("read sso subject")?,
            actor,
            roles,
            levels,
        },
    )))
}
