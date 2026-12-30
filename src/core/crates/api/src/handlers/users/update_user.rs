// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use crate::authorization::require;
use crate::error::ApiResultExt;
use crate::extract::{ApiJson, ApiPath};
use crate::handlers::users::{
    AccountWriteLock, USER_COLUMNS, User, UserResponse, account_write_authorization,
    deserialize_present, forbidden, hash_password, lock_account_write, not_found,
    protect_last_enabled_superadmin, read_user, row_to_user, user_authorization,
    user_write_response,
};
use crate::jwt::VerifiedSession;
use crate::response::{ResponseData, ResponseError};
use crate::state::AppState;
use axum::extract::State;
use axum::{Extension, http::StatusCode};
use chrono::Utc;
use patrolli::authz::{Action, Resource};
use patrolli::db::authz::AuthorizationSnapshot;
use patrolli::db::schema::{AdmStatus, RefreshTokens, Users};
use sea_query::{Expr, ExprTrait, PostgresQueryBuilder, Query as DbQuery};
use sea_query_postgres::PostgresBinder;
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use utoipa::ToSchema;
use uuid::Uuid;

/// Omitted and null fields keep their values. Supplied nulls still require field authorization.
#[derive(Debug, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct UpdateUserRequest {
    #[schema(example = "operator")]
    #[serde(default, deserialize_with = "deserialize_present")]
    pub username: Option<Option<String>>,
    #[schema(example = "new-password")]
    #[serde(default, deserialize_with = "deserialize_present")]
    pub password: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_present")]
    pub display_name: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_present")]
    pub email: Option<Option<String>>,
    #[schema(value_type = Option<i16>)]
    #[serde(default, deserialize_with = "deserialize_present")]
    pub adm_status: Option<Option<AdmStatus>>,
    #[serde(default, deserialize_with = "deserialize_present")]
    pub allow_sso: Option<Option<bool>>,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
#[serde(transparent)]
pub struct UpdateUserResponse(pub UserResponse);

/// Update a user
///
/// Only supplied fields change. Password resets require users:reset_password,
/// even for the caller; self-service uses the change-password endpoint.
/// Changing the password, username or allow_sso also requires the caller's role
/// to cover every permission in the target's role.
#[utoipa::path(
    patch,
    path = "/users/{user_id}",
    params(
        ("user_id" = Uuid, Path, description = "User UUID")
    ),
    request_body(
        content = UpdateUserRequest,
        description = "Update user request body",
        content_type = "application/json",
    ),
    responses(
        (status = 200, description = "User updated", body = ResponseData<UpdateUserResponse>),
        (status = 400, description = "Validation error", body = ResponseError),
        (status = 404, description = "User not found", body = ResponseError),
        (status = 403, description = "Forbidden", body = ResponseError),
        (status = 409, description = "Username already exists or cannot disable the last enabled Superadmin with a local password", body = ResponseError),
        (status = 413, description = "Request body too large", body = ResponseError),
        (status = 415, description = "Expected application/json", body = ResponseError),
        (status = 422, description = "JSON does not match the expected request body", body = ResponseError),
        (status = 500, description = "Internal server error", body = ResponseError)
    ),
    tag = "users",
    security(
        ("bearerAuth" = [])
    )
)]
pub async fn update_user(
    State(state): State<Arc<AppState>>,
    Extension(session): Extension<VerifiedSession>,
    ApiPath(user_id): ApiPath<Uuid>,
    ApiJson(payload): ApiJson<UpdateUserRequest>,
) -> Result<ResponseData<UpdateUserResponse>, ResponseError> {
    if payload.username.is_none()
        && payload.password.is_none()
        && payload.display_name.is_none()
        && payload.email.is_none()
        && payload.adm_status.is_none()
        && payload.allow_sso.is_none()
    {
        return Err(ResponseError::from_status(StatusCode::BAD_REQUEST)
            .with_title("Validation error")
            .with_detail("At least one field must be supplied"));
    }
    // validate request
    if payload
        .username
        .as_ref()
        .and_then(Option::as_ref)
        .is_some_and(|name| name.trim().is_empty())
    {
        return Err(ResponseError::from_status(StatusCode::BAD_REQUEST)
            .with_title("Validation error")
            .with_detail("Username cannot be empty"));
    }
    if payload
        .username
        .as_ref()
        .and_then(Option::as_ref)
        .is_some_and(|name| name.trim() != name)
    {
        return Err(ResponseError::from_status(StatusCode::BAD_REQUEST)
            .with_title("Validation error")
            .with_detail("Username cannot start or end with whitespace"));
    }
    if payload
        .password
        .as_ref()
        .and_then(Option::as_ref)
        .is_some_and(|password| password.trim().is_empty())
    {
        return Err(ResponseError::from_status(StatusCode::BAD_REQUEST)
            .with_title("Validation error")
            .with_detail("Password cannot be empty"));
    }

    let mut client = state.db_pool.get().await.ctx("get database connection")?;
    let connection: &tokio_postgres::Client = &client;
    let target = read_user(connection, user_id).await?;
    let snapshot = user_authorization(connection, session.user_id, &[target.role_id]).await?;
    payload.authorize(&snapshot, &target)?;
    let password_hash = match payload.password.as_ref().and_then(Option::as_ref) {
        Some(password) => Some(hash_password(connection, password).await?),
        None => None,
    };
    let tx = client.transaction().await.ctx("start transaction")?;
    let mode = if matches!(payload.adm_status, Some(Some(AdmStatus::Disabled))) {
        AccountWriteLock::Removal
    } else {
        AccountWriteLock::Ordinary
    };
    lock_account_write(&tx, session.user_id, user_id, mode).await?;
    let target = read_user(&*tx, user_id).await?;
    let snapshot = account_write_authorization(&tx, &session, &[target.role_id]).await?;
    payload.authorize(&snapshot, &target)?;

    if matches!(payload.adm_status, Some(Some(AdmStatus::Disabled))) {
        protect_last_enabled_superadmin(&tx, user_id).await?;
    }

    // check new username is not taken
    if let Some(username) = payload.username.as_ref().and_then(Option::as_ref) {
        let (sql, values) = DbQuery::select()
            .column(Users::UserId)
            .from(Users::Table)
            .and_where(Expr::col(Users::Username).eq(username))
            .and_where(Expr::col(Users::UserId).ne(user_id))
            .build_postgres(PostgresQueryBuilder);
        let taken = tx
            .query_opt(sql.as_str(), &values.as_params())
            .await
            .ctx("check username")?;
        if taken.is_some() {
            return Err(ResponseError::from_status(StatusCode::CONFLICT)
                .with_title("Username already exists")
                .with_detail("Choose a different username."));
        }
    }

    let password_changed = payload.password.as_ref().is_some_and(Option::is_some);
    let disabled = matches!(payload.adm_status, Some(Some(AdmStatus::Disabled)));

    // update only the fields that were sent
    let mut query = DbQuery::update();
    query
        .table(Users::Table)
        .value(Users::LastUpdated, Utc::now())
        .and_where(Expr::col(Users::UserId).eq(user_id))
        .returning(DbQuery::returning().columns(USER_COLUMNS));
    if let Some(username) = payload.username.flatten() {
        query.value(Users::Username, username);
    }
    if let Some(password_hash) = password_hash {
        query.value(Users::PasswordHash, password_hash);
    }
    if let Some(display_name) = payload.display_name.flatten() {
        query.value(Users::DisplayName, display_name);
    }
    if let Some(email) = payload.email.flatten() {
        query.value(Users::Email, email);
    }
    if let Some(adm_status) = payload.adm_status.flatten() {
        query.value(Users::AdmStatus, adm_status as i16);
    }
    if let Some(allow_sso) = payload.allow_sso.flatten() {
        query.value(Users::AllowSso, allow_sso);
    }
    let (sql, values) = query.build_postgres(PostgresQueryBuilder);

    let row = tx
        .query_opt(sql.as_str(), &values.as_params())
        .await
        .ctx("update user")?
        .ok_or_else(|| not_found(user_id))?;
    let updated = row_to_user(&row).ctx("parse user")?;

    // end the user's sessions when disabled or given a new password
    if disabled || password_changed {
        let (sql, values) = DbQuery::delete()
            .from_table(RefreshTokens::Table)
            .and_where(Expr::col(RefreshTokens::UserId).eq(user_id))
            .build_postgres(PostgresQueryBuilder);
        tx.execute(sql.as_str(), &values.as_params())
            .await
            .ctx("revoke refresh tokens")?;
    }
    let response = user_write_response(&*tx, &snapshot, updated).await?;
    tx.commit().await.ctx("commit transaction")?;
    Ok(ResponseData::from_status(StatusCode::OK).with_data(UpdateUserResponse(response)))
}

impl UpdateUserRequest {
    fn authorize(
        &self,
        snapshot: &AuthorizationSnapshot,
        target: &User,
    ) -> Result<(), ResponseError> {
        let target = target.target(snapshot)?;
        let actor = snapshot.actor();
        if (self.display_name.is_some() || self.email.is_some()) && !actor.can_edit_profile(target)
        {
            return Err(forbidden());
        }
        for (supplied, action) in [
            (self.username.is_some(), Action::UsersEdit),
            (self.password.is_some(), Action::UsersResetPassword),
            (self.allow_sso.is_some(), Action::UsersManageSso),
        ] {
            if supplied && !actor.can_change_sign_in(action, target) {
                return Err(forbidden());
            }
        }
        if self.adm_status.is_some() {
            require(actor, Action::UsersSetStatus, Resource::User(target))?;
        }
        Ok(())
    }
}
