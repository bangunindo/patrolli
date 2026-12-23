// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use super::{COLUMNS, LookupTableResponse, row_to_table};
use crate::{
    error::ApiResultExt,
    response::{ResponseData, ResponseError},
    state::AppState,
};
use axum::{
    extract::{Query, State},
    http::StatusCode,
};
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
              (status = 401, description = "Unauthenticated", body = ResponseError),
              (status = 403, description = "Permission denied", body = ResponseError),
              (status = 500, description = "Internal server error", body = ResponseError)),
    tag = "lookup_tables", security(("bearerAuth" = [])))]
pub async fn list_lookup_tables(
    State(state): State<Arc<AppState>>,
    Query(params): Query<ListLookupTablesRequest>,
) -> Result<ResponseData<ListLookupTablesResponse>, ResponseError> {
    let client = state.db_pool.get().await.ctx("get database connection")?;
    let limit = i64::try_from(params.limit).bad_request("Invalid limit")?;
    let offset = i64::try_from(params.offset).bad_request("Invalid offset")?;
    let name = params.name.map(|name| format!("%{name}%"));
    let rows = client.query(
        &format!("SELECT {COLUMNS} FROM lookup_tables WHERE ($1::text IS NULL OR name ILIKE $1) ORDER BY name, lookup_table_id LIMIT $2 OFFSET $3"),
        &[&name, &limit, &offset],
    ).await.ctx("query lookup tables")?;
    let lookup_tables = rows
        .iter()
        .map(row_to_table)
        .collect::<anyhow::Result<Vec<_>>>()
        .ctx("parse lookup tables")?;
    let total: i64 = client
        .query_one(
            "SELECT count(*) FROM lookup_tables WHERE ($1::text IS NULL OR name ILIKE $1)",
            &[&name],
        )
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
