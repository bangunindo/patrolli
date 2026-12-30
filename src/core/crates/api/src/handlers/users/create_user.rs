// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use crate::error::ApiResultExt;
use crate::extract::ApiJson;
use crate::handlers::users::{
    AccountWriteLock, USER_COLUMNS, UserResponse, account_write_authorization, default_role_id,
    hash_password, lock_account_write, require_create, row_to_user, user_authorization,
    user_write_response,
};
use crate::jwt::VerifiedSession;
use crate::response::{ResponseData, ResponseError};
use crate::state::AppState;
use axum::{Extension, extract::State, http::StatusCode};
use chrono::Utc;
use patrolli::db::schema::{AdmStatus, Users, default_adm_status};
use sea_query::{Expr, ExprTrait, PostgresQueryBuilder, Query as DbQuery};
use sea_query_postgres::PostgresBinder;
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use utoipa::ToSchema;
use uuid::Uuid;

#[derive(Debug, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct CreateUserRequest {
    #[schema(example = "operator")]
    pub username: String,
    #[schema(example = "password")]
    pub password: Option<String>,
    pub display_name: Option<String>,
    pub email: Option<String>,
    /// Defaults to builtin Member. Other roles also require `users:assign_role`.
    /// The creator must cover the initial role's grants, including Member's.
    pub role_id: Option<Uuid>,
    #[serde(default)]
    pub allow_sso: bool,
    #[serde(default = "default_adm_status")]
    #[schema(default = default_adm_status, value_type = i16)]
    pub adm_status: AdmStatus,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
#[serde(transparent)]
pub struct CreateUserResponse(pub UserResponse);

/// Create a user
#[utoipa::path(
    post,
    path = "/users",
    request_body(
        content = CreateUserRequest,
        description = "Create user request body",
        content_type = "application/json",
    ),
    responses(
        (status = 201, description = "User created", body = ResponseData<CreateUserResponse>),
        (status = 400, description = "Validation error", body = ResponseError),
        (status = 403, description = "Forbidden", body = ResponseError),
        (status = 404, description = "Role not found", body = ResponseError),
        (status = 409, description = "Username already exists", body = ResponseError),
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
pub async fn create_user(
    State(state): State<Arc<AppState>>,
    Extension(session): Extension<VerifiedSession>,
    ApiJson(payload): ApiJson<CreateUserRequest>,
) -> Result<ResponseData<CreateUserResponse>, ResponseError> {
    // validate request
    if payload.username.trim().is_empty() {
        return Err(ResponseError::from_status(StatusCode::BAD_REQUEST)
            .with_title("Validation error")
            .with_detail("Username cannot be empty"));
    }
    if payload.username.trim() != payload.username {
        return Err(ResponseError::from_status(StatusCode::BAD_REQUEST)
            .with_title("Validation error")
            .with_detail("Username cannot start or end with whitespace"));
    }
    if payload
        .password
        .as_ref()
        .is_some_and(|password| password.trim().is_empty())
    {
        return Err(ResponseError::from_status(StatusCode::BAD_REQUEST)
            .with_title("Validation error")
            .with_detail("Password cannot be empty"));
    }

    let mut client = state.db_pool.get().await.ctx("get database connection")?;
    let connection: &tokio_postgres::Client = &client;
    let role_id = match payload.role_id {
        Some(role_id) => role_id,
        None => default_role_id(connection).await?,
    };
    let snapshot = user_authorization(connection, session.user_id, &[role_id]).await?;
    require_create(&snapshot, role_id)?;
    let password_hash = match &payload.password {
        Some(password) => Some(hash_password(connection, password).await?),
        None => None,
    };
    let tx = client.transaction().await.ctx("start transaction")?;
    lock_account_write(
        &tx,
        session.user_id,
        session.user_id,
        AccountWriteLock::Ordinary,
    )
    .await?;
    let snapshot = account_write_authorization(&tx, &session, &[role_id]).await?;
    require_create(&snapshot, role_id)?;

    // check username is not taken
    let (sql, values) = DbQuery::select()
        .column(Users::UserId)
        .from(Users::Table)
        .and_where(Expr::col(Users::Username).eq(&payload.username))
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

    // insert user
    let mut query = DbQuery::insert();
    query
        .into_table(Users::Table)
        .columns([
            Users::UserId,
            Users::RoleId,
            Users::Username,
            Users::PasswordHash,
            Users::DisplayName,
            Users::Email,
            Users::AdmStatus,
            Users::AllowSso,
            Users::LastUpdated,
        ])
        .values([
            Uuid::now_v7().into(),
            role_id.into(),
            payload.username.into(),
            password_hash.into(),
            payload.display_name.into(),
            payload.email.into(),
            (payload.adm_status as i16).into(),
            payload.allow_sso.into(),
            Utc::now().into(),
        ])
        .ctx("build insert query")?
        .returning(DbQuery::returning().columns(USER_COLUMNS));
    let (sql, values) = query.build_postgres(PostgresQueryBuilder);

    let row = tx
        .query_one(sql.as_str(), &values.as_params())
        .await
        .ctx("create user")?;
    let created = row_to_user(&row).ctx("parse user")?;
    let response = user_write_response(&*tx, &snapshot, created).await?;
    tx.commit().await.ctx("commit transaction")?;

    Ok(ResponseData::from_status(StatusCode::CREATED).with_data(CreateUserResponse(response)))
}
