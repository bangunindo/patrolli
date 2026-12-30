// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use crate::OrderByDirection;
use crate::error::ApiResultExt;
use crate::handlers::list_filters::search_pattern;
use crate::handlers::users::{
    USER_COLUMNS, User, get_user::GetUserResponse, require_users_view, row_to_user,
    user_authorization, user_responses,
};
use crate::response::{ResponseData, ResponseError};
use crate::state::AppState;
use axum::http::StatusCode;
use axum::{Extension, extract::State};
use axum_extra::extract::{Query as ApiQuery, QueryRejection};
use patrolli::authz::Actor;
use patrolli::db::query::generate_count_query;
use patrolli::db::schema::Users;
use sea_query::extension::postgres::PgExpr;
use sea_query::{
    ColumnRef, Expr, ExprTrait, IntoColumnRef, PostgresQueryBuilder, Query as DbQuery,
};
use sea_query_postgres::PostgresBinder;
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

#[derive(Clone, Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
#[serde(deny_unknown_fields)]
pub struct ListUserRequest {
    /// Include actions available to the caller on each user.
    #[serde(default)]
    #[param(default = false)]
    pub include_capabilities: bool,
    pub user_ids: Option<Vec<Uuid>>,
    /// Repeat to include users with any of these roles.
    pub role_ids: Option<Vec<Uuid>>,
    /// Repeat to exclude users with any of these roles, even if also included.
    pub exclude_role_ids: Option<Vec<Uuid>>,
    /// Case-insensitive substring of the username or display name. Never searches email.
    pub search: Option<String>,
    pub username: Option<String>,
    #[serde(default = "default_list_user_limit")]
    pub limit: u64,
    #[serde(default = "default_list_user_offset")]
    pub offset: u64,
    #[serde(default)]
    pub order_by: UserOrderBy,
    #[serde(default)]
    pub order_dir: OrderByDirection,
}

fn default_list_user_limit() -> u64 {
    20
}

fn default_list_user_offset() -> u64 {
    0
}

#[derive(Default, Clone, Debug, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum UserOrderBy {
    #[default]
    Username,
    LastUpdated,
}

impl From<UserOrderBy> for ColumnRef {
    fn from(value: UserOrderBy) -> Self {
        match value {
            UserOrderBy::Username => Users::Username,
            UserOrderBy::LastUpdated => Users::LastUpdated,
        }
        .into_column_ref()
    }
}

#[derive(Debug, Clone, Serialize, ToSchema)]
#[serde(transparent)]
pub struct ListUserResponseInner(pub GetUserResponse);

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct ListUserResponse {
    pub users: Vec<ListUserResponseInner>,
    pub total: u32,
}

/// List users
#[utoipa::path(
    get,
    path = "/users",
    params(ListUserRequest),
    responses(
        (status = 200, description = "List of users", body = ResponseData<ListUserResponse>),
        (status = 400, description = "Unsupported query or invalid input", body = ResponseError),
        (status = 403, description = "Forbidden", body = ResponseError),
        (status = 500, description = "Internal server error", body = ResponseError)
    ),
    tag = "users",
    security(
        ("bearerAuth" = [])
    )
)]
pub async fn list_users(
    State(state): State<Arc<AppState>>,
    Extension(actor): Extension<Actor>,
    query: Result<ApiQuery<ListUserRequest>, QueryRejection>,
) -> Result<ResponseData<ListUserResponse>, ResponseError> {
    require_users_view(&actor)?;
    let ApiQuery(params) = query.bad_request("Invalid user query")?;

    let mut client = state.db_pool.get().await.ctx("get database connection")?;
    let tx = client
        .build_transaction()
        .isolation_level(tokio_postgres::IsolationLevel::RepeatableRead)
        .read_only(true)
        .start()
        .await
        .ctx("start user read snapshot")?;

    // list users, filtered
    let mut query = DbQuery::select();
    query.columns(USER_COLUMNS).from(Users::Table);

    if let Some(search) = &params.search {
        let pattern = search_pattern(search);
        query.and_where(
            Expr::col(Users::Username)
                .ilike(pattern.clone())
                .or(Expr::col(Users::DisplayName).ilike(pattern)),
        );
    }

    if let Some(username) = &params.username {
        query.and_where(Expr::col(Users::Username).ilike(format!("%{}%", username)));
    }

    if let Some(user_ids) = &params.user_ids {
        query.and_where(Expr::col(Users::UserId).is_in(user_ids.clone()));
    }

    if let Some(role_ids) = params.role_ids {
        query.and_where(Expr::col(Users::RoleId).is_in(role_ids));
    }

    if let Some(role_ids) = params.exclude_role_ids {
        query.and_where(Expr::col(Users::RoleId).is_not_in(role_ids));
    }

    let total_query = generate_count_query(&query);

    query.order_by(params.order_by, params.order_dir.into());
    query.limit(params.limit).offset(params.offset);

    let (sql, values) = query.build_postgres(PostgresQueryBuilder);
    let rows = tx
        .query(sql.as_str(), &values.as_params())
        .await
        .ctx("execute query")?;

    let users = rows
        .iter()
        .map(row_to_user)
        .collect::<Result<Vec<User>, _>>()
        .ctx("parse users")?;
    let role_ids: Vec<_> = users.iter().map(|user| user.role_id).collect();
    let snapshot = user_authorization(&*tx, actor.user_id(), &role_ids).await?;
    require_users_view(snapshot.actor())?;
    let users = user_responses(&*tx, &snapshot, users, params.include_capabilities)
        .await?
        .into_iter()
        .map(ListUserResponseInner)
        .collect();

    // count all matches, ignoring limit and offset
    let (sql, values) = total_query.build_postgres(PostgresQueryBuilder);
    let total: i64 = tx
        .query_one(sql.as_str(), &values.as_params())
        .await
        .ctx("execute total count query")?
        .get(0);

    tx.commit().await.ctx("finish user read snapshot")?;
    Ok(
        ResponseData::from_status(StatusCode::OK).with_data(ListUserResponse {
            users,
            total: total as u32,
        }),
    )
}
