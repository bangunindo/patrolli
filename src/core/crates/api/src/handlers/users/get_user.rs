// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use crate::error::ApiResultExt;
use crate::handlers::users::{
    USER_COLUMNS, UserResponse, not_found, require_users_view, row_to_user, user_authorization,
    user_responses,
};
use crate::response::{ResponseData, ResponseError};
use crate::state::AppState;
use axum::http::StatusCode;
use axum::{
    Extension,
    extract::{Path, Query, State, rejection::QueryRejection},
};
use patrolli::authz::{Action, Actor, Resource, UserTarget};
use patrolli::db::schema::Users;
use sea_query::{Expr, ExprTrait, PostgresQueryBuilder, Query as DbQuery};
use sea_query_postgres::PostgresBinder;
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct GetUserRequest {
    /// Include actions available to the caller on this user.
    #[serde(default)]
    #[param(default = false)]
    pub include_capabilities: bool,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct UserCapabilities {
    pub can_edit_profile: bool,
    pub can_edit_username: bool,
    pub can_reset_password: bool,
    pub can_change_status: bool,
    pub can_manage_sso: bool,
    pub can_assign_role: bool,
    pub can_delete: bool,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct GetUserResponse {
    #[serde(flatten)]
    pub user: UserResponse,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub capabilities: Option<UserCapabilities>,
}

impl UserCapabilities {
    pub(super) fn new(actor: &Actor, target: UserTarget<'_>) -> Self {
        let resource = Resource::User(target);
        Self {
            can_edit_profile: actor.can_edit_profile(target),
            can_edit_username: actor.can_change_sign_in(Action::UsersEdit, target),
            can_reset_password: actor.can_change_sign_in(Action::UsersResetPassword, target),
            can_change_status: actor.allows(Action::UsersSetStatus, resource),
            can_manage_sso: actor.can_change_sign_in(Action::UsersManageSso, target),
            can_assign_role: actor.can_start_role_assignment(target),
            can_delete: actor.allows(Action::UsersDelete, resource),
        }
    }
}

/// Get a user by ID
#[utoipa::path(
    get,
    path = "/users/{user_id}",
    params(
        ("user_id" = Uuid, Path, description = "User UUID"),
        GetUserRequest
    ),
    responses(
        (status = 200, description = "User found", body = ResponseData<GetUserResponse>),
        (status = 400, description = "Invalid user query", body = ResponseError),
        (status = 403, description = "Forbidden", body = ResponseError),
        (status = 404, description = "User not found", body = ResponseError),
        (status = 500, description = "Internal server error", body = ResponseError)
    ),
    tag = "users",
    security(
        ("bearerAuth" = [])
    )
)]
pub async fn get_user(
    State(state): State<Arc<AppState>>,
    Extension(actor): Extension<Actor>,
    Path(user_id): Path<Uuid>,
    query: Result<Query<GetUserRequest>, QueryRejection>,
) -> Result<ResponseData<GetUserResponse>, ResponseError> {
    require_users_view(&actor)?;
    let Query(params) = query.bad_request("Invalid user query")?;

    let (sql, values) = DbQuery::select()
        .columns(USER_COLUMNS)
        .from(Users::Table)
        .and_where(Expr::col(Users::UserId).eq(user_id))
        .build_postgres(PostgresQueryBuilder);

    let mut client = state.db_pool.get().await.ctx("get database connection")?;
    let tx = client
        .build_transaction()
        .isolation_level(tokio_postgres::IsolationLevel::RepeatableRead)
        .read_only(true)
        .start()
        .await
        .ctx("start user read snapshot")?;
    let row = tx
        .query_opt(sql.as_str(), &values.as_params())
        .await
        .ctx("query user")?
        .ok_or_else(|| not_found(user_id))?;
    let user = row_to_user(&row).ctx("parse user")?;

    let snapshot = user_authorization(&*tx, actor.user_id(), &[user.role_id]).await?;
    require_users_view(snapshot.actor())?;
    let response = user_responses(&*tx, &snapshot, vec![user], params.include_capabilities)
        .await?
        .remove(0);
    tx.commit().await.ctx("finish user read snapshot")?;
    Ok(ResponseData::from_status(StatusCode::OK).with_data(response))
}
