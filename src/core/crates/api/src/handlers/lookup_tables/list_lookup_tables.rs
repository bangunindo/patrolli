// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use super::types::{LookupTableResponse, row_to_table};
use crate::extract::ApiQuery;
use crate::{
    error::ApiResultExt,
    response::{ResponseData, ResponseError},
    state::AppState,
};
use axum::{extract::State, http::StatusCode};
use patrolli::db::query::{LookupTableParams, lookup_tables};
use patrolli::db::schema::{LOOKUP_TABLE_COLUMNS, LookupTables};
use sea_query::extension::postgres::PgExpr;
use sea_query::{Expr, Func, Order, PostgresQueryBuilder};
use sea_query_postgres::PostgresBinder;
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use utoipa::{IntoParams, ToSchema};

#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct ListLookupTablesRequest {
    pub name: Option<String>,
    #[serde(default = "default_limit")]
    pub limit: u64,
    #[serde(default)]
    pub offset: u64,
}

fn default_limit() -> u64 {
    20
}

#[derive(Debug, Serialize, ToSchema)]
pub struct ListLookupTablesResponse {
    pub lookup_tables: Vec<LookupTableResponse>,
    pub total: u64,
}

/// List lookup table definitions
#[utoipa::path(get, path = "/lookup-tables", params(ListLookupTablesRequest),
    responses((status = 200, description = "Lookup tables", body = ResponseData<ListLookupTablesResponse>),
              (status = 400, description = "Invalid query parameters", body = ResponseError),
              (status = 401, description = "Unauthenticated", body = ResponseError),
              (status = 403, description = "Permission denied", body = ResponseError),
              (status = 500, description = "Internal server error", body = ResponseError)),
    tag = "lookup_tables", security(("bearerAuth" = [])))]
pub async fn list_lookup_tables(
    State(state): State<Arc<AppState>>,
    ApiQuery(params): ApiQuery<ListLookupTablesRequest>,
) -> Result<ResponseData<ListLookupTablesResponse>, ResponseError> {
    let client = state.db_pool.get().await.ctx("get database connection")?;
    let limit = i64::try_from(params.limit).bad_request("Invalid limit")?;
    let offset = i64::try_from(params.offset).bad_request("Invalid offset")?;
    let mut query_params = LookupTableParams::new();
    query_params.with_columns(LOOKUP_TABLE_COLUMNS.to_vec());
    let mut query = lookup_tables(query_params);
    if let Some(name) = params.name {
        query.and_where(Expr::col(LookupTables::Name).ilike(format!("%{name}%")));
    }
    let mut total_query = query.clone();
    total_query
        .clear_selects()
        .expr(Func::count(Expr::col(LookupTables::LookupTableId)));
    query
        .order_by(LookupTables::Name, Order::Asc)
        .order_by(LookupTables::LookupTableId, Order::Asc)
        .limit(limit as u64)
        .offset(offset as u64);
    let (sql, values) = query.build_postgres(PostgresQueryBuilder);
    let rows = client
        .query(&sql, &values.as_params())
        .await
        .ctx("query lookup tables")?;
    let lookup_tables = rows
        .iter()
        .map(row_to_table)
        .collect::<anyhow::Result<Vec<_>>>()
        .ctx("parse lookup tables")?;
    let (sql, values) = total_query.build_postgres(PostgresQueryBuilder);
    let total: i64 = client
        .query_one(&sql, &values.as_params())
        .await
        .ctx("count lookup tables")?
        .get(0);
    Ok(
        ResponseData::from_status(StatusCode::OK).with_data(ListLookupTablesResponse {
            lookup_tables,
            total: total as u64,
        }),
    )
}
