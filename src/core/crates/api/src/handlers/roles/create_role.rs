// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use crate::error::ApiResultExt;
use crate::extract::ApiJson;
use crate::handlers::roles::{
    RoleLevel, RoleWriteResponse, forbidden, insert_grants, lock_role_write, name, saved,
};
use crate::jwt::VerifiedSession;
use crate::response::{ResponseData, ResponseError};
use crate::state::AppState;
use axum::http::StatusCode;
use axum::{Extension, extract::State};
use patrolli::authz::{Action, Grant, RoleDefinition};
use patrolli::db::schema::Roles;
use sea_query::{PostgresQueryBuilder, Query as DbQuery};
use sea_query_postgres::PostgresBinder;
use serde::Deserialize;
use std::sync::Arc;
use utoipa::ToSchema;
use uuid::Uuid;

#[derive(Debug, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct CreateRoleRequest {
    pub name: String,
    pub level: RoleLevel,
    pub permissions: Vec<Grant>,
}

/// Create a custom role
#[utoipa::path(
    post,
    path = "/roles",
    request_body(
        content = CreateRoleRequest,
        description = "Create a custom role",
        content_type = "application/json",
    ),
    responses(
        (status = 201, description = "Created custom role", body = ResponseData<RoleWriteResponse>),
        (status = 400, description = "Invalid definition", body = ResponseError),
        (status = 401, description = "Unauthorized", body = ResponseError),
        (status = 403, description = "Forbidden", body = ResponseError),
        (status = 409, description = "Duplicate name", body = ResponseError),
        (status = 413, description = "Request too large", body = ResponseError),
        (status = 415, description = "Expected JSON", body = ResponseError),
        (status = 422, description = "JSON does not match the expected request body", body = ResponseError),
        (status = 500, description = "Internal server error", body = ResponseError)
    ),
    tag = "roles",
    security(
        ("bearerAuth" = [])
    )
)]
pub async fn create_role(
    State(state): State<Arc<AppState>>,
    Extension(session): Extension<VerifiedSession>,
    ApiJson(request): ApiJson<CreateRoleRequest>,
) -> Result<ResponseData<RoleWriteResponse>, ResponseError> {
    let name = name(&request.name)?;

    let mut client = state.db_pool.get().await.ctx("get database connection")?;
    let tx = client.transaction().await.ctx("start role creation")?;
    let snapshot = lock_role_write(&tx, &session, &[Action::RolesCreate], None).await?;

    let id = Uuid::now_v7();
    let level_id = request.level.resolve_id(&tx).await?;
    let proposed = snapshot
        .validate_role(RoleDefinition {
            role_id: id,
            builtin_key: None,
            administration_level_id: level_id,
            permissions: request.permissions,
        })
        .bad_request("Invalid role definition")?;
    if !snapshot.actor().can_create_role(&proposed) {
        return Err(forbidden());
    }

    let (sql, values) = DbQuery::insert()
        .into_table(Roles::Table)
        .columns([Roles::RoleId, Roles::Name, Roles::AdministrationLevelId])
        .values([id.into(), name.into(), level_id.into()])
        .ctx("build role insert")?
        .returning(DbQuery::returning().column(Roles::LastUpdated))
        .build_postgres(PostgresQueryBuilder);
    let last_updated = saved(tx.query_one(sql.as_str(), &values.as_params()).await)?;
    insert_grants(&tx, id, &proposed.definition().permissions).await?;

    tx.commit().await.ctx("commit role creation")?;

    Ok(
        ResponseData::from_status(StatusCode::CREATED).with_data(RoleWriteResponse {
            role_id: id,
            last_updated,
        }),
    )
}
