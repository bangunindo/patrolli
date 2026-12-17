// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use crate::error::ApiResultExt;
use crate::handlers::users::{require_users_view, user_authorization};
use crate::response::{ResponseData, ResponseError};
use crate::state::AppState;
use axum::http::StatusCode;
use axum::{Extension, extract::State};
use patrolli::authz::{Action, Actor, Scope};
use patrolli::db::schema::{AdmStatus, Users};
use sea_query::{Asterisk, Expr, ExprTrait, Func, PostgresQueryBuilder, Query as DbQuery};
use sea_query_postgres::PostgresBinder;
use serde::Serialize;
use std::sync::Arc;
use utoipa::ToSchema;

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct UserSummaryResponse {
    pub total: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub allow_sso: Option<u32>,
    pub disabled: u32,
}

/// Get user counts
#[utoipa::path(
    get,
    path = "/users/summary",
    responses(
        (status = 200, description = "User counts", body = ResponseData<UserSummaryResponse>),
        (status = 403, description = "Forbidden", body = ResponseError),
        (status = 500, description = "Internal server error", body = ResponseError)
    ),
    tag = "users",
    security(
        ("bearerAuth" = [])
    )
)]
pub async fn get_user_summary(
    State(state): State<Arc<AppState>>,
    Extension(actor): Extension<Actor>,
) -> Result<ResponseData<UserSummaryResponse>, ResponseError> {
    require_users_view(&actor)?;
    // count users, sso users and disabled users
    let (sql, values) = DbQuery::select()
        .expr(Func::count(Expr::col(Asterisk)))
        .expr(Func::count(Expr::case(
            Expr::col(Users::AllowSso).eq(true),
            Expr::col(Users::UserId),
        )))
        .expr(Func::count(Expr::case(
            Expr::col(Users::AdmStatus).eq(AdmStatus::Disabled as i16),
            Expr::col(Users::UserId),
        )))
        .from(Users::Table)
        .build_postgres(PostgresQueryBuilder);

    let mut client = state.db_pool.get().await.ctx("get database connection")?;
    let tx = client
        .build_transaction()
        .isolation_level(tokio_postgres::IsolationLevel::RepeatableRead)
        .read_only(true)
        .start()
        .await
        .ctx("start user read snapshot")?;
    let snapshot = user_authorization(&*tx, actor.user_id(), &[]).await?;
    require_users_view(snapshot.actor())?;
    // Only an explicit all-population grant can disclose the aggregate.
    let all_sso = snapshot
        .actor()
        .role()
        .definition()
        .permissions
        .iter()
        .any(|grant| grant.action == Action::UsersViewSso && grant.scope == Scope::All);
    let row = tx
        .query_one(sql.as_str(), &values.as_params())
        .await
        .ctx("query user summary")?;

    tx.commit().await.ctx("finish user read snapshot")?;
    Ok(
        ResponseData::from_status(StatusCode::OK).with_data(UserSummaryResponse {
            total: row.get::<_, i64>(0) as u32,
            allow_sso: all_sso.then(|| row.get::<_, i64>(1) as u32),
            disabled: row.get::<_, i64>(2) as u32,
        }),
    )
}
