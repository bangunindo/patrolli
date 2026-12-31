// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use crate::authorization::require;
use crate::error::ApiResultExt;
use crate::extract::ApiJson;
use crate::handlers::auth::TokenResponse;
use crate::handlers::users::{
    AccountWriteLock, account_write_authorization, hash_password, lock_account_write,
    user_authorization,
};
use crate::jwt::{VerifiedSession, issue_pair};
use crate::response::{ResponseData, ResponseError};
use crate::state::AppState;
use axum::{Extension, extract::State, http::StatusCode};
use chrono::Utc;
use patrolli::authz::{Action, Actor, Resource, UserTarget};
use patrolli::db::schema::{RefreshTokens, Users};
use sea_query::{Expr, ExprTrait, PostgresQueryBuilder, Query as DbQuery};
use sea_query_postgres::PostgresBinder;
use serde::Deserialize;
use std::sync::Arc;
use tracing::info;
use utoipa::ToSchema;

#[derive(Debug, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct ChangePasswordRequest {
    #[schema(example = "password")]
    pub current_password: String,
    #[schema(example = "new-password")]
    pub new_password: String,
}

/// Change password endpoint
///
/// Updates a user's password after verifying their current credentials.
/// Only for the caller's own password; changing another user's password is
/// `PATCH /api/v1/users/{user_id}`.
#[utoipa::path(
	post,
	path = "/change-password",
	request_body = ChangePasswordRequest,
	responses(
		(status = 200, description = "Password updated", body = ResponseData<TokenResponse>),
		(status = 400, description = "Invalid input", body = ResponseError),
		(status = 401, description = "Invalid credentials", body = ResponseError),
		(status = 403, description = "Account has no password or is disabled", body = ResponseError),
		(status = 413, description = "Request body too large", body = ResponseError),
		(status = 415, description = "Expected application/json", body = ResponseError),
		(status = 422, description = "JSON does not match the expected request body", body = ResponseError),
		(status = 500, description = "Internal server error", body = ResponseError)
	),
	tag = "auth",
    security(
        ("bearerAuth" = [])
    )
)]
pub async fn change_password(
    State(state): State<Arc<AppState>>,
    Extension(session): Extension<VerifiedSession>,
    ApiJson(payload): ApiJson<ChangePasswordRequest>,
) -> Result<ResponseData<TokenResponse>, ResponseError> {
    let user_id = session.user_id;

    if payload.new_password.trim().is_empty() {
        return Err(ResponseError::from_status(StatusCode::BAD_REQUEST)
            .with_title("Invalid password")
            .with_detail("New password must not be empty"));
    }

    if payload.current_password == payload.new_password {
        return Err(ResponseError::from_status(StatusCode::BAD_REQUEST)
            .with_title("Invalid password")
            .with_detail("New password must be different from current password"));
    }

    let mut conn = state.db_pool.get().await.ctx("get database connection")?;

    let connection: &tokio_postgres::Client = &conn;
    let snapshot = user_authorization(connection, user_id, &[]).await?;
    require_change_own_password(snapshot.actor())?;
    let (sql, values) = DbQuery::select()
        .column(Users::PasswordHash)
        .from(Users::Table)
        .and_where(Expr::col(Users::UserId).eq(user_id))
        .build_postgres(PostgresQueryBuilder);
    let row = conn
        .query_opt(&sql, &values.as_params())
        .await
        .ctx("query password")?
        .ok_or_else(invalid_credentials)?;
    let stored_hash: Option<String> = row.get(0);
    let stored_hash = stored_hash.ok_or_else(|| {
        ResponseError::from_status(StatusCode::FORBIDDEN)
            .with_title("Not permitted")
            .with_detail("This account has no password to change.")
    })?;
    let (sql, values) = DbQuery::select()
        .expr(Expr::cust_with_values(
            "crypt($1, $2) = $2",
            [&payload.current_password, &stored_hash],
        ))
        .build_postgres(PostgresQueryBuilder);
    let valid: bool = conn
        .query_one(&sql, &values.as_params())
        .await
        .ctx("verify current password")?
        .get(0);
    if !valid {
        return Err(invalid_credentials());
    }
    let new_hash = hash_password(connection, &payload.new_password).await?;

    let tx = conn.transaction().await.ctx("start transaction")?;
    lock_account_write(&tx, user_id, user_id, AccountWriteLock::Ordinary).await?;
    let snapshot = account_write_authorization(&tx, &session, &[]).await?;
    require_change_own_password(snapshot.actor())?;
    let (sql, values) = DbQuery::update()
        .table(Users::Table)
        .value(Users::PasswordHash, new_hash)
        .value(Users::LastUpdated, Utc::now())
        .and_where(Expr::col(Users::UserId).eq(user_id))
        .and_where(Expr::col(Users::PasswordHash).eq(stored_hash))
        .build_postgres(PostgresQueryBuilder);
    let updated = tx
        .execute(&sql, &values.as_params())
        .await
        .ctx("update password")?;
    if updated == 0 {
        return Err(invalid_credentials());
    }

    // Log every session out, including this one. Access tokens already handed
    // out stay valid until they expire; that window is the access token TTL.
    let (sql, values) = DbQuery::delete()
        .from_table(RefreshTokens::Table)
        .and_where(Expr::col(RefreshTokens::UserId).eq(user_id))
        .build_postgres(PostgresQueryBuilder);
    tx.execute(sql.as_str(), &values.as_params())
        .await
        .ctx("revoke refresh tokens")?;

    // Re-issue for the caller, so changing your own password is not a logout.
    let (access_token, refresh_token, expires_in) =
        issue_pair(&tx, &state.jwt, user_id, &snapshot.username)
            .await
            .ctx("issue tokens")?;

    tx.commit().await.ctx("commit transaction")?;
    info!(target: "patrolli::api::audit", "password changed, refresh tokens revoked");

    Ok(
        ResponseData::from_status(StatusCode::OK).with_data(TokenResponse {
            access_token,
            refresh_token,
            expires_in,
        }),
    )
}

pub(super) fn require_change_own_password(actor: &Actor) -> Result<(), ResponseError> {
    require(
        actor,
        Action::UsersChangeOwnPassword,
        Resource::User(UserTarget {
            user_id: actor.user_id(),
            role: actor.role(),
        }),
    )
}

fn invalid_credentials() -> ResponseError {
    ResponseError::from_status(StatusCode::UNAUTHORIZED)
        .with_title("Invalid credentials")
        .with_detail("Current password is incorrect or has changed")
}
