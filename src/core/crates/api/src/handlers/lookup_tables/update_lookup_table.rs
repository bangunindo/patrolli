// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use super::types::{LookupTableRequest, LookupTableResponse, not_found, row_to_table};
use super::validation::validate_bgp;
use crate::extract::{ApiJson, ApiPath};
use crate::{
    error::ApiResultExt,
    response::{ResponseData, ResponseError},
    state::AppState,
};
use axum::{extract::State, http::StatusCode};
use chrono::Utc;
use patrolli::config::lookup_table::{KeyKind, SourceKind};
use patrolli::db::schema::{LOOKUP_TABLE_COLUMNS, LookupTables};
use sea_query::{Expr, ExprTrait, PostgresQueryBuilder, Query as DbQuery};
use sea_query_postgres::PostgresBinder;
use std::sync::Arc;
use uuid::Uuid;

/// Update a lookup table definition
#[utoipa::path(put, path = "/lookup-tables/{lookup_table_id}",
    params(("lookup_table_id" = Uuid, Path, description = "Lookup table UUID")), request_body = LookupTableRequest,
    responses((status = 200, description = "Lookup table updated", body = ResponseData<LookupTableResponse>),
              (status = 400, description = "Validation error", body = ResponseError),
              (status = 409, description = "BGP listener already assigned", body = ResponseError),
              (status = 401, description = "Unauthenticated", body = ResponseError),
              (status = 403, description = "Permission denied", body = ResponseError),
              (status = 404, description = "Lookup table not found", body = ResponseError),
              (status = 413, description = "Request body too large", body = ResponseError),
              (status = 415, description = "Expected application/json", body = ResponseError),
              (status = 422, description = "JSON does not match the expected request body", body = ResponseError),
              (status = 500, description = "Internal server error", body = ResponseError)),
    tag = "lookup_tables", security(("bearerAuth" = [])))]
pub async fn update_lookup_table(
    State(state): State<Arc<AppState>>,
    ApiPath(id): ApiPath<Uuid>,
    ApiJson(payload): ApiJson<LookupTableRequest>,
) -> Result<ResponseData<LookupTableResponse>, ResponseError> {
    let (table, adm_status, labels) = payload.into_table(id).bad_request("Validation error")?;
    let mut client = state.db_pool.get().await.ctx("get database connection")?;
    let source_kind = SourceKind::from(&table.source).to_string();
    let key_kind = KeyKind::from(&table.key).to_string();
    let source = table.source.to_json_value().ctx("serialize source")?;
    let key = table.key.to_json_value().ctx("serialize key")?;
    let status = adm_status as i16;
    let tx = client.transaction().await.ctx("start transaction")?;
    validate_bgp(&tx, &table).await?;
    let (sql, values) = DbQuery::update()
        .table(LookupTables::Table)
        .value(LookupTables::Name, table.name)
        .value(LookupTables::Type, source_kind)
        .value(LookupTables::AdmStatus, status)
        .value(LookupTables::Labels, labels)
        .value(LookupTables::LastUpdated, Utc::now())
        .value(LookupTables::Source, source)
        .value(LookupTables::KeyType, key_kind)
        .value(LookupTables::Key, key)
        .and_where(Expr::col(LookupTables::LookupTableId).eq(id))
        .returning(DbQuery::returning().exprs(LOOKUP_TABLE_COLUMNS.map(Expr::from)))
        .build_postgres(PostgresQueryBuilder);
    let row = tx
        .query_opt(&sql, &values.as_params())
        .await
        .ctx("update lookup table")?
        .ok_or_else(|| not_found(id))?;
    let response = row_to_table(&row).ctx("parse lookup table")?;
    tx.commit().await.ctx("commit transaction")?;
    Ok(ResponseData::from_status(StatusCode::OK).with_data(response))
}
