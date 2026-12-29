// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use crate::error::ApiResultExt;
use crate::handlers::roles::{forbidden, lock_role_write, missing, role_id};
use crate::jwt::VerifiedSession;
use crate::response::ResponseError;
use crate::state::AppState;
use axum::http::StatusCode;
use axum::{
    Extension,
    extract::{Path, State, rejection::PathRejection},
};
use patrolli::authz::{Action, Resource};
use patrolli::db::schema::{Roles, Users};
use sea_query::{Expr, ExprTrait, PostgresQueryBuilder, Query as DbQuery};
use sea_query_postgres::PostgresBinder;
use std::sync::Arc;
use uuid::Uuid;

/// Delete an unassigned custom role
#[utoipa::path(
    delete,
    path = "/roles/{role_id}",
    params(
        ("role_id" = Uuid, Path, description = "Role UUID")
    ),
    responses(
        (status = 204, description = "Deleted unassigned custom role"),
        (status = 400, description = "Invalid role ID", body = ResponseError),
        (status = 401, description = "Unauthorized", body = ResponseError),
        (status = 403, description = "Forbidden", body = ResponseError),
        (status = 404, description = "Role not found", body = ResponseError),
        (status = 409, description = "Role still assigned", body = ResponseError),
        (status = 500, description = "Internal server error", body = ResponseError)
    ),
    tag = "roles",
    security(
        ("bearerAuth" = [])
    )
)]
pub async fn delete_role(
    State(state): State<Arc<AppState>>,
    Extension(session): Extension<VerifiedSession>,
    path: Result<Path<Uuid>, PathRejection>,
) -> Result<StatusCode, ResponseError> {
    let id = role_id(path)?;

    let mut client = state.db_pool.get().await.ctx("get database connection")?;
    let tx = client.transaction().await.ctx("start role deletion")?;
    let snapshot = lock_role_write(&tx, &session, &[Action::RolesDelete], Some(id)).await?;
    let current = snapshot.role(id).ok_or_else(missing)?;
    if !snapshot
        .actor()
        .allows(Action::RolesDelete, Resource::Role(current))
    {
        return Err(forbidden());
    }

    let assignees = DbQuery::select()
        .column(Users::UserId)
        .from(Users::Table)
        .and_where(Expr::col(Users::RoleId).eq(id))
        .to_owned();
    let (sql, values) = DbQuery::delete()
        .from_table(Roles::Table)
        .and_where(Expr::col(Roles::RoleId).eq(id))
        .and_where(Expr::exists(assignees).not())
        .build_postgres(PostgresQueryBuilder);

    if tx
        .execute(sql.as_str(), &values.as_params())
        .await
        .ctx("delete role")?
        == 0
    {
        return Err(ResponseError::from_status(StatusCode::CONFLICT)
            .with_title("Reassign users before deleting this role"));
    }

    tx.commit().await.ctx("commit role deletion")?;

    Ok(StatusCode::NO_CONTENT)
}
