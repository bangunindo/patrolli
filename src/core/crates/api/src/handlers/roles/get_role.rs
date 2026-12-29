// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use crate::error::ApiResultExt;
use crate::handlers::roles::{
    NoParams, RoleSummary, invalid, missing, read_snapshot, role_id, summaries, summary,
};
use crate::response::{ResponseData, ResponseError};
use crate::state::AppState;
use axum::http::StatusCode;
use axum::{
    Extension,
    extract::{
        Path, Query, State,
        rejection::{PathRejection, QueryRejection},
    },
};
use patrolli::authz::{Actor, Grant};
use patrolli::db::schema::Roles;
use sea_query::{Expr, ExprTrait, PostgresQueryBuilder};
use sea_query_postgres::PostgresBinder;
use serde::Serialize;
use std::sync::Arc;
use utoipa::ToSchema;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct GetRoleResponse {
    #[serde(flatten)]
    pub summary: RoleSummary,
    pub permissions: Vec<Grant>,
}

/// Get a role by ID
#[utoipa::path(
    get,
    path = "/roles/{role_id}",
    params(
        ("role_id" = Uuid, Path, description = "Role UUID")
    ),
    responses(
        (status = 200, description = "Role with its explicit grants", body = ResponseData<GetRoleResponse>),
        (status = 400, description = "Invalid role request", body = ResponseError),
        (status = 401, description = "Unauthorized", body = ResponseError),
        (status = 403, description = "Forbidden", body = ResponseError),
        (status = 404, description = "Role not found", body = ResponseError),
        (status = 500, description = "Internal server error", body = ResponseError)
    ),
    tag = "roles",
    security(
        ("bearerAuth" = [])
    )
)]
pub async fn get_role(
    State(state): State<Arc<AppState>>,
    Extension(actor): Extension<Actor>,
    path: Result<Path<Uuid>, PathRejection>,
    query: Result<Query<NoParams>, QueryRejection>,
) -> Result<ResponseData<GetRoleResponse>, ResponseError> {
    query.map_err(|_| invalid("Unexpected query parameters"))?;
    let id = role_id(path)?;

    let mut client = state.db_pool.get().await.ctx("get database connection")?;
    let (tx, snapshot) = read_snapshot(&mut client, &actor, &[id]).await?;

    let mut permissions = snapshot
        .role(id)
        .ok_or_else(missing)?
        .definition()
        .permissions
        .clone();
    permissions.sort_by_key(|grant| grant.action.as_str());

    let (sql, values) = summaries(snapshot.actor())
        .and_where(Expr::col(Roles::RoleId).eq(id))
        .build_postgres(PostgresQueryBuilder);
    let summary = summary(
        &tx.query_one(sql.as_str(), &values.as_params())
            .await
            .ctx("read role summary")?,
    )?;

    tx.commit().await.ctx("finish role detail")?;

    Ok(
        ResponseData::from_status(StatusCode::OK).with_data(GetRoleResponse {
            summary,
            permissions,
        }),
    )
}
