// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use crate::error::ApiResultExt;
use crate::extract::ApiPath;
use crate::handlers::users::update_user::UpdateUserResponse;
use crate::handlers::users::{
    AccountWriteLock, USER_COLUMNS, account_write_authorization, forbidden, lock_account_write,
    not_found, read_user, row_to_user, user_write_response,
};
use crate::jwt::VerifiedSession;
use crate::response::{ResponseData, ResponseError};
use crate::state::AppState;
use axum::{Extension, extract::State, http::StatusCode};
use chrono::Utc;
use patrolli::authz::Action;
use patrolli::db::schema::Users;
use sea_query::{Expr, ExprTrait, PostgresQueryBuilder, Query as DbQuery};
use sea_query_postgres::PostgresBinder;
use std::sync::Arc;
use uuid::Uuid;

/// Unlink a user's SSO account
///
/// The next SSO login that matches the username links again, so this also fixes a
/// user whose identity provider account was recreated. `allow_sso` is not changed.
/// Requires users:manage_sso, and the caller's role must cover every permission in
/// the target's role.
#[utoipa::path(
    post,
    path = "/users/{user_id}/unlink-sso",
    params(
        ("user_id" = Uuid, Path, description = "User UUID")
    ),
    responses(
        (status = 200, description = "User unlinked", body = ResponseData<UpdateUserResponse>),
        (status = 400, description = "Invalid path parameters", body = ResponseError),
        (status = 403, description = "Forbidden", body = ResponseError),
        (status = 404, description = "User not found", body = ResponseError),
        (status = 500, description = "Internal server error", body = ResponseError)
    ),
    tag = "users",
    security(
        ("bearerAuth" = [])
    )
)]
pub async fn unlink_sso(
    State(state): State<Arc<AppState>>,
    Extension(session): Extension<VerifiedSession>,
    ApiPath(user_id): ApiPath<Uuid>,
) -> Result<ResponseData<UpdateUserResponse>, ResponseError> {
    let (sql, values) = DbQuery::update()
        .table(Users::Table)
        .value(Users::OidcSubject, Option::<String>::None)
        .value(Users::LastUpdated, Utc::now())
        .and_where(Expr::col(Users::UserId).eq(user_id))
        .returning(DbQuery::returning().columns(USER_COLUMNS))
        .build_postgres(PostgresQueryBuilder);

    let mut client = state.db_pool.get().await.ctx("get database connection")?;
    let tx = client.transaction().await.ctx("start transaction")?;
    lock_account_write(&tx, session.user_id, user_id, AccountWriteLock::Ordinary).await?;
    let target = read_user(&*tx, user_id).await?;
    let snapshot = account_write_authorization(&tx, &session, &[target.role_id]).await?;
    if !snapshot
        .actor()
        .can_change_sign_in(Action::UsersManageSso, target.target(&snapshot)?)
    {
        return Err(forbidden());
    }
    let row = tx
        .query_opt(sql.as_str(), &values.as_params())
        .await
        .ctx("unlink sso")?
        .ok_or_else(|| not_found(user_id))?;
    let unlinked = row_to_user(&row).ctx("parse user")?;
    let response = user_write_response(&*tx, &snapshot, unlinked).await?;
    tx.commit().await.ctx("commit transaction")?;
    Ok(ResponseData::from_status(StatusCode::OK).with_data(UpdateUserResponse(response)))
}
