// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use crate::authorization::require;
use crate::error::ApiResultExt;
use crate::extract::ApiPath;
use crate::handlers::users::{
    AccountWriteLock, account_write_authorization, lock_account_write, not_found,
    protect_last_enabled_superadmin, read_user,
};
use crate::jwt::VerifiedSession;
use crate::response::{ResponseData, ResponseError};
use crate::state::AppState;
use axum::{Extension, extract::State, http::StatusCode};
use patrolli::authz::{Action, Resource};
use patrolli::db::schema::Users;
use sea_query::{Expr, ExprTrait, PostgresQueryBuilder, Query as DbQuery};
use sea_query_postgres::PostgresBinder;
use std::sync::Arc;
use uuid::Uuid;

type DeleteUserResponse = ();

/// Delete a user
#[utoipa::path(
    delete,
    path = "/users/{user_id}",
    params(
        ("user_id" = Uuid, Path, description = "User UUID")
    ),
    responses(
        (status = 204, description = "User deleted", body = ResponseData<DeleteUserResponse>),
        (status = 400, description = "Invalid path parameters", body = ResponseError),
        (status = 403, description = "Forbidden", body = ResponseError),
        (status = 404, description = "User not found", body = ResponseError),
        (status = 409, description = "Cannot delete the last enabled Superadmin with a local password", body = ResponseError),
        (status = 500, description = "Internal server error", body = ResponseError)
    ),
    tag = "users",
    security(
        ("bearerAuth" = [])
    )
)]
pub async fn delete_user(
    State(state): State<Arc<AppState>>,
    Extension(session): Extension<VerifiedSession>,
    ApiPath(user_id): ApiPath<Uuid>,
) -> Result<ResponseData<DeleteUserResponse>, ResponseError> {
    // delete user, its refresh tokens go with it
    let (sql, values) = DbQuery::delete()
        .from_table(Users::Table)
        .and_where(Expr::col(Users::UserId).eq(user_id))
        .build_postgres(PostgresQueryBuilder);

    let mut client = state.db_pool.get().await.ctx("get database connection")?;
    let tx = client.transaction().await.ctx("start transaction")?;
    lock_account_write(&tx, session.user_id, user_id, AccountWriteLock::Removal).await?;
    let target = read_user(&*tx, user_id).await?;
    let snapshot = account_write_authorization(&tx, &session, &[target.role_id]).await?;
    require(
        snapshot.actor(),
        Action::UsersDelete,
        Resource::User(target.target(&snapshot)?),
    )?;
    protect_last_enabled_superadmin(&tx, user_id).await?;
    let deleted = tx
        .execute(sql.as_str(), &values.as_params())
        .await
        .ctx("delete user")?;
    if deleted == 0 {
        return Err(not_found(user_id));
    }
    tx.commit().await.ctx("commit transaction")?;

    Ok(ResponseData::from_status(StatusCode::NO_CONTENT))
}
