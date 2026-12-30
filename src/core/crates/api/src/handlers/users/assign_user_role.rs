// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use crate::error::ApiResultExt;
use crate::extract::{ApiJson, ApiPath};
use crate::handlers::users::update_user::UpdateUserResponse;
use crate::handlers::users::{
    AccountWriteLock, USER_COLUMNS, account_write_authorization, destination_role, forbidden,
    lock_account_write, protect_last_enabled_superadmin, read_user, row_to_user,
    user_authorization, user_write_response,
};
use crate::jwt::VerifiedSession;
use crate::response::{ResponseData, ResponseError};
use crate::state::AppState;
use axum::{Extension, extract::State, http::StatusCode};
use chrono::Utc;
use patrolli::authz::BuiltinRole;
use patrolli::db::schema::Users;
use sea_query::{Expr, ExprTrait, PostgresQueryBuilder, Query};
use sea_query_postgres::PostgresBinder;
use serde::Deserialize;
use std::sync::Arc;
use utoipa::ToSchema;
use uuid::Uuid;

#[derive(Debug, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct AssignUserRoleRequest {
    pub role_id: Uuid,
}

/// Assign a role using current target protection and destination delegation limits.
#[utoipa::path(
    put,
    path = "/users/{user_id}/role",
    params(("user_id" = Uuid, Path, description = "User UUID")),
    request_body = AssignUserRoleRequest,
    responses(
        (status = 200, description = "User role assigned", body = ResponseData<UpdateUserResponse>),
        (status = 400, description = "Invalid input", body = ResponseError),
        (status = 403, description = "Forbidden", body = ResponseError),
        (status = 404, description = "User or role not found", body = ResponseError),
        (status = 409, description = "Cannot demote the last enabled Superadmin with a local password", body = ResponseError),
        (status = 413, description = "Request body too large", body = ResponseError),
        (status = 415, description = "Expected application/json", body = ResponseError),
        (status = 422, description = "JSON does not match the expected request body", body = ResponseError),
        (status = 500, description = "Internal server error", body = ResponseError)
    ),
    tag = "users",
    security(("bearerAuth" = []))
)]
pub async fn assign_user_role(
    State(state): State<Arc<AppState>>,
    Extension(session): Extension<VerifiedSession>,
    ApiPath(user_id): ApiPath<Uuid>,
    ApiJson(payload): ApiJson<AssignUserRoleRequest>,
) -> Result<ResponseData<UpdateUserResponse>, ResponseError> {
    let mut client = state.db_pool.get().await.ctx("get database connection")?;
    let tx = client.transaction().await.ctx("start transaction")?;
    // The target may become Superadmin while this request waits for the lock.
    lock_account_write(&tx, session.user_id, user_id, AccountWriteLock::Removal).await?;
    let target = read_user(&*tx, user_id).await?;
    let snapshot =
        account_write_authorization(&tx, &session, &[target.role_id, payload.role_id]).await?;
    let destination = destination_role(&snapshot, payload.role_id)?;
    if !snapshot
        .actor()
        .can_assign_role(target.target(&snapshot)?, destination)
    {
        return Err(forbidden());
    }
    let updated = if target.role_id == payload.role_id {
        target
    } else {
        if target.target(&snapshot)?.role.definition().builtin_key == Some(BuiltinRole::Superadmin)
        {
            protect_last_enabled_superadmin(&tx, user_id).await?;
        }
        let (sql, values) = Query::update()
            .table(Users::Table)
            .value(Users::RoleId, payload.role_id)
            .value(Users::LastUpdated, Utc::now())
            .and_where(Expr::col(Users::UserId).eq(user_id))
            .returning(Query::returning().columns(USER_COLUMNS))
            .build_postgres(PostgresQueryBuilder);
        let row = tx
            .query_one(&sql, &values.as_params())
            .await
            .ctx("assign user role")?;
        row_to_user(&row).ctx("parse user")?
    };
    // Use the new role's grants for a self-assignment response.
    let snapshot = user_authorization(&*tx, session.user_id, &[updated.role_id]).await?;
    let response = user_write_response(&*tx, &snapshot, updated).await?;
    tx.commit().await.ctx("commit transaction")?;
    Ok(ResponseData::from_status(StatusCode::OK).with_data(UpdateUserResponse(response)))
}
