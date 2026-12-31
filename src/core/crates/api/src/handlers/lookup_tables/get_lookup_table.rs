// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use super::types::{LookupTableResponse, not_found, row_to_table};
use crate::extract::ApiPath;
use crate::{
    error::ApiResultExt,
    response::{ResponseData, ResponseError},
    state::AppState,
};
use axum::{extract::State, http::StatusCode};
use patrolli::db::query::{LookupTableParams, lookup_tables};
use patrolli::db::schema::{LOOKUP_TABLE_COLUMNS, LookupTables};
use sea_query::{Expr, ExprTrait, PostgresQueryBuilder};
use sea_query_postgres::PostgresBinder;
use std::sync::Arc;
use uuid::Uuid;

/// Get a lookup table definition
#[utoipa::path(get, path = "/lookup-tables/{lookup_table_id}",
    params(("lookup_table_id" = Uuid, Path, description = "Lookup table UUID")),
    responses((status = 200, description = "Lookup table", body = ResponseData<LookupTableResponse>),
              (status = 400, description = "Invalid path parameters", body = ResponseError),
              (status = 401, description = "Unauthenticated", body = ResponseError),
              (status = 403, description = "Permission denied", body = ResponseError),
              (status = 404, description = "Lookup table not found", body = ResponseError),
              (status = 500, description = "Internal server error", body = ResponseError)),
    tag = "lookup_tables", security(("bearerAuth" = [])))]
pub async fn get_lookup_table(
    State(state): State<Arc<AppState>>,
    ApiPath(id): ApiPath<Uuid>,
) -> Result<ResponseData<LookupTableResponse>, ResponseError> {
    let client = state.db_pool.get().await.ctx("get database connection")?;
    let mut params = LookupTableParams::new();
    params.with_columns(LOOKUP_TABLE_COLUMNS.to_vec());
    let (sql, values) = lookup_tables(params)
        .and_where(Expr::col(LookupTables::LookupTableId).eq(id))
        .build_postgres(PostgresQueryBuilder);
    let row = client
        .query_opt(&sql, &values.as_params())
        .await
        .ctx("query lookup table")?
        .ok_or_else(|| not_found(id))?;
    Ok(ResponseData::from_status(StatusCode::OK)
        .with_data(row_to_table(&row).ctx("parse lookup table")?))
}
