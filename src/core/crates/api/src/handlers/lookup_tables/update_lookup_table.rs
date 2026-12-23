// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use super::{
    COLUMNS, LookupTableRequest, LookupTableResponse, not_found, row_to_table, validate_bgp,
};
use crate::{
    error::ApiResultExt,
    response::{ResponseData, ResponseError},
    state::AppState,
};
use axum::{
    Json,
    extract::{Path, State},
    http::StatusCode,
};
use chrono::Utc;
use patrolli::config::lookup_table::{KeyKind, SourceKind};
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
              (status = 500, description = "Internal server error", body = ResponseError)),
    tag = "lookup_tables", security(("bearerAuth" = [])))]
pub async fn update_lookup_table(
    State(state): State<Arc<AppState>>,
    Path(id): Path<Uuid>,
    Json(payload): Json<LookupTableRequest>,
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
    let row = tx.query_opt(
        &format!("UPDATE lookup_tables SET name=$2, type=$3, adm_status=$4, labels=$5, last_updated=$6, source=$7, key_type=$8, key=$9 WHERE lookup_table_id=$1 RETURNING {COLUMNS}"),
        &[&table.id, &table.name, &source_kind, &status, &labels, &Utc::now(), &source, &key_kind, &key],
    ).await.ctx("update lookup table")?.ok_or_else(|| not_found(id))?;
    let response = row_to_table(&row).ctx("parse lookup table")?;
    tx.commit().await.ctx("commit transaction")?;
    Ok(ResponseData::from_status(StatusCode::OK).with_data(response))
}
