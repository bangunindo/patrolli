// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use crate::error::ApiResultExt;
use crate::handlers::roles::{
    RoleLevel, RoleWriteResponse, body, forbidden, insert_grants, invalid, lock_role_write,
    missing, name, role_id, saved,
};
use crate::jwt::VerifiedSession;
use crate::response::{ResponseData, ResponseError};
use crate::state::AppState;
use axum::http::StatusCode;
use axum::{
    Extension, Json,
    extract::{
        Path, State,
        rejection::{JsonRejection, PathRejection},
    },
};
use chrono::Utc;
use patrolli::authz::{Action, Grant, Resource};
use patrolli::db::schema::{RolePermissions, Roles};
use sea_query::{Expr, ExprTrait, LockType, PostgresQueryBuilder, Query as DbQuery};
use sea_query_postgres::PostgresBinder;
use serde::{Deserialize, Deserializer};
use std::sync::Arc;
use utoipa::ToSchema;
use uuid::Uuid;

#[derive(Debug, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct UpdateRoleRequest {
    /// Requires `roles:edit_metadata`. Only custom roles can be renamed.
    #[serde(default, deserialize_with = "present")]
    #[schema(nullable = false)]
    pub name: Option<String>,
    /// Requires `roles:edit` at both the current and proposed levels.
    #[serde(default, deserialize_with = "present")]
    #[schema(nullable = false)]
    pub level: Option<RoleLevel>,
    /// Requires `roles:edit`. Replaces all grants. An empty array revokes all grants.
    #[serde(default, deserialize_with = "present")]
    #[schema(nullable = false)]
    pub permissions: Option<Vec<Grant>>,
}

fn present<'de, D: Deserializer<'de>, T: Deserialize<'de>>(d: D) -> Result<Option<T>, D::Error> {
    T::deserialize(d).map(Some)
}

/// Update a role
#[utoipa::path(
    patch,
    path = "/roles/{role_id}",
    params(
        ("role_id" = Uuid, Path, description = "Role UUID")
    ),
    request_body(
        content = UpdateRoleRequest,
        description = "Update a role",
        content_type = "application/json",
    ),
    responses(
        (status = 200, description = "Updated role", body = ResponseData<RoleWriteResponse>),
        (status = 400, description = "Invalid role update", body = ResponseError),
        (status = 401, description = "Unauthorized", body = ResponseError),
        (status = 403, description = "Forbidden", body = ResponseError),
        (status = 404, description = "Role not found", body = ResponseError),
        (status = 409, description = "Duplicate name", body = ResponseError),
        (status = 413, description = "Request too large", body = ResponseError),
        (status = 415, description = "Expected JSON", body = ResponseError),
        (status = 500, description = "Internal server error", body = ResponseError)
    ),
    tag = "roles",
    security(
        ("bearerAuth" = [])
    )
)]
pub async fn update_role(
    State(state): State<Arc<AppState>>,
    Extension(session): Extension<VerifiedSession>,
    path: Result<Path<Uuid>, PathRejection>,
    payload: Result<Json<UpdateRoleRequest>, JsonRejection>,
) -> Result<ResponseData<RoleWriteResponse>, ResponseError> {
    let id = role_id(path)?;
    let request = body(payload)?;
    let actions: &[Action] = match (
        request.name.is_some(),
        request.level.is_some() || request.permissions.is_some(),
    ) {
        (true, true) => &[Action::RolesEditMetadata, Action::RolesEdit],
        (true, false) => &[Action::RolesEditMetadata],
        (false, true) => &[Action::RolesEdit],
        (false, false) => return Err(invalid("Empty role update")),
    };

    let mut client = state.db_pool.get().await.ctx("get database connection")?;
    let tx = client.transaction().await.ctx("start role update")?;
    let snapshot = lock_role_write(&tx, &session, actions, Some(id)).await?;
    let current = snapshot.role(id).ok_or_else(missing)?;

    let mut definition = current.definition().clone();
    if let Some(level) = request.level {
        definition.administration_level_id = level.resolve_id(&tx).await?;
    }
    definition.permissions.sort_by_key(|g| g.action);
    let mut replace = false;
    if let Some(mut grants) = request.permissions {
        grants.sort_by_key(|g| g.action);
        replace = grants != definition.permissions;
        definition.permissions = grants;
    }

    let proposed = snapshot
        .validate_role(definition)
        .bad_request("Invalid role definition")?;
    let actor = snapshot.actor();
    if actions.contains(&Action::RolesEditMetadata)
        && ![current, &proposed]
            .into_iter()
            .all(|role| actor.allows(Action::RolesEditMetadata, Resource::Role(role)))
    {
        return Err(forbidden());
    }
    if actions.contains(&Action::RolesEdit) && !actor.can_edit_role(current, &proposed) {
        return Err(forbidden());
    }

    let (sql, values) = DbQuery::select()
        .columns([Roles::Name, Roles::LastUpdated])
        .from(Roles::Table)
        .and_where(Expr::col(Roles::RoleId).eq(id))
        .lock(LockType::Update)
        .build_postgres(PostgresQueryBuilder);
    let row = tx
        .query_one(sql.as_str(), &values.as_params())
        .await
        .ctx("lock role")?;

    let current_name: &str = row.get("name");
    let new_name = request
        .name
        .as_deref()
        .map(name)
        .transpose()?
        .unwrap_or(current_name);
    let level = proposed.definition().administration_level_id;
    let last_updated = if replace
        || new_name != current_name
        || level != current.definition().administration_level_id
    {
        let (sql, values) = DbQuery::update()
            .table(Roles::Table)
            .value(Roles::Name, new_name)
            .value(Roles::AdministrationLevelId, level)
            .value(Roles::LastUpdated, Utc::now())
            .and_where(Expr::col(Roles::RoleId).eq(id))
            .returning(DbQuery::returning().column(Roles::LastUpdated))
            .build_postgres(PostgresQueryBuilder);
        saved(tx.query_one(sql.as_str(), &values.as_params()).await)?
    } else {
        row.get("last_updated")
    };

    if replace {
        let (sql, values) = DbQuery::delete()
            .from_table(RolePermissions::Table)
            .and_where(Expr::col(RolePermissions::RoleId).eq(id))
            .build_postgres(PostgresQueryBuilder);
        tx.execute(sql.as_str(), &values.as_params())
            .await
            .ctx("clear role grants")?;
        insert_grants(&tx, id, &proposed.definition().permissions).await?;
    }

    tx.commit().await.ctx("commit role update")?;

    Ok(
        ResponseData::from_status(StatusCode::OK).with_data(RoleWriteResponse {
            role_id: id,
            last_updated,
        }),
    )
}
