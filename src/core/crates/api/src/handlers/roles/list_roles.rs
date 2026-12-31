// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use crate::error::ApiResultExt;
use crate::handlers::list_filters::search_pattern;
use crate::handlers::roles::{
    RoleCapabilities, RoleSummary, invalid, read_snapshot, summaries, summary,
};
use crate::handlers::users::user_authorization;
use crate::response::{ResponseData, ResponseError};
use crate::state::AppState;
use axum::http::StatusCode;
use axum::{
    Extension,
    extract::{Query, State, rejection::QueryRejection},
};
use patrolli::authz::Actor;
use patrolli::db::query::generate_count_query;
use patrolli::db::schema::Roles;
use sea_query::extension::postgres::PgExpr;
use sea_query::{Expr, ExprTrait, Order, PostgresQueryBuilder};
use sea_query_postgres::PostgresBinder;
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use utoipa::{IntoParams, ToSchema};

#[derive(Clone, Debug, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum RoleType {
    Builtin,
    Custom,
}

#[derive(Clone, Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
#[serde(deny_unknown_fields)]
pub struct ListRoleRequest {
    /// Case-insensitive substring of the role name.
    pub search: Option<String>,
    pub r#type: Option<RoleType>,
    /// Include actions available to the caller on each role.
    #[serde(default)]
    #[param(default = false)]
    pub include_capabilities: bool,
    #[param(minimum = 1, maximum = 100, default = 20)]
    pub limit: Option<u64>,
    #[param(minimum = 0, default = 0)]
    pub offset: Option<i64>,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct ListRoleResponse {
    pub roles: Vec<RoleSummary>,
    pub total: i64,
}

/// List roles
#[utoipa::path(
    get,
    path = "/roles",
    params(ListRoleRequest),
    responses(
        (status = 200, description = "Cluster roles ordered by name and ID", body = ResponseData<ListRoleResponse>),
        (status = 400, description = "Invalid filters or pagination", body = ResponseError),
        (status = 401, description = "Unauthorized", body = ResponseError),
        (status = 403, description = "Forbidden", body = ResponseError),
        (status = 500, description = "Internal server error", body = ResponseError)
    ),
    tag = "roles",
    security(
        ("bearerAuth" = [])
    )
)]
pub async fn list_roles(
    State(state): State<Arc<AppState>>,
    Extension(actor): Extension<Actor>,
    query: Result<Query<ListRoleRequest>, QueryRejection>,
) -> Result<ResponseData<ListRoleResponse>, ResponseError> {
    let Query(page) = query.map_err(|_| invalid("Invalid role query"))?;
    let limit = page.limit.unwrap_or(20);
    let offset = page.offset.unwrap_or(0);
    if !(1..=100).contains(&limit) || offset < 0 {
        return Err(invalid("Invalid role pagination"));
    }

    let mut client = state.db_pool.get().await.ctx("get database connection")?;
    let (tx, snapshot) = read_snapshot(&mut client, &actor, &[]).await?;

    let mut query = summaries(snapshot.actor());
    if let Some(search) = &page.search {
        query.and_where(Expr::col((Roles::Table, Roles::Name)).ilike(search_pattern(search)));
    }
    if let Some(role_type) = page.r#type {
        let key = Expr::col(Roles::BuiltinKey);
        query.and_where(match role_type {
            RoleType::Builtin => key.is_not_null(),
            RoleType::Custom => key.is_null(),
        });
    }

    let total_query = generate_count_query(&query);
    let (sql, values) = query
        .order_by((Roles::Table, Roles::Name), Order::Asc)
        .order_by(Roles::RoleId, Order::Asc)
        .limit(limit)
        .offset(offset as u64)
        .build_postgres(PostgresQueryBuilder);
    let mut roles = tx
        .query(sql.as_str(), &values.as_params())
        .await
        .ctx("list roles")?
        .iter()
        .map(summary)
        .collect::<Result<Vec<_>, _>>()?;

    if page.include_capabilities && !roles.is_empty() {
        let ids: Vec<_> = roles.iter().map(|role| role.role_id).collect();
        let snapshot = user_authorization(&*tx, actor.user_id(), &ids).await?;
        for summary in &mut roles {
            let role = snapshot
                .role(summary.role_id)
                .ok_or_else(|| anyhow::anyhow!("listed role is missing"))
                .ctx("resolve role capabilities")?;
            summary.capabilities = Some(RoleCapabilities::new(snapshot.actor(), role));
        }
    }

    let (sql, values) = total_query.build_postgres(PostgresQueryBuilder);
    let total = tx
        .query_one(sql.as_str(), &values.as_params())
        .await
        .ctx("count roles")?
        .get(0);

    tx.commit().await.ctx("finish role list")?;

    Ok(ResponseData::from_status(StatusCode::OK).with_data(ListRoleResponse { roles, total }))
}
