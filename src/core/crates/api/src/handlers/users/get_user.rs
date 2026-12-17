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
    extract::{Path, State},
};
use patrolli::authz::Actor;
use patrolli::db::schema::Users;
use sea_query::{Expr, ExprTrait, PostgresQueryBuilder, Query as DbQuery};
use sea_query_postgres::PostgresBinder;
use serde::Serialize;
use std::sync::Arc;
use utoipa::ToSchema;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, ToSchema)]
#[serde(transparent)]
pub struct GetUserResponse(pub UserResponse);

/// Get a user by ID
#[utoipa::path(
    get,
    path = "/users/{user_id}",
    params(
        ("user_id" = Uuid, Path, description = "User UUID")
    ),
    responses(
        (status = 200, description = "User found", body = ResponseData<GetUserResponse>),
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
) -> Result<ResponseData<GetUserResponse>, ResponseError> {
    require_users_view(&actor)?;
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
    let response = user_responses(&*tx, &snapshot, vec![user]).await?.remove(0);
    tx.commit().await.ctx("finish user read snapshot")?;
    Ok(ResponseData::from_status(StatusCode::OK).with_data(GetUserResponse(response)))
}
