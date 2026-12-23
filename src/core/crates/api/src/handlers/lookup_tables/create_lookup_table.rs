// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use super::{COLUMNS, LookupTableRequest, LookupTableResponse, row_to_table, validate_bgp};
use crate::{
    error::ApiResultExt,
    response::{ResponseData, ResponseError},
    state::AppState,
};
use axum::{Json, extract::State, http::StatusCode};
use chrono::Utc;
use patrolli::config::lookup_table::{KeyKind, SourceKind};
use std::sync::Arc;
use uuid::Uuid;

/// Create a lookup table definition
#[utoipa::path(post, path = "/lookup-tables", request_body = LookupTableRequest,
    responses((status = 201, description = "Lookup table created", body = ResponseData<LookupTableResponse>),
              (status = 400, description = "Validation error", body = ResponseError),
              (status = 409, description = "BGP listener already assigned", body = ResponseError),
              (status = 401, description = "Unauthenticated", body = ResponseError),
              (status = 403, description = "Permission denied", body = ResponseError),
              (status = 500, description = "Internal server error", body = ResponseError)),
    tag = "lookup_tables", security(("bearerAuth" = [])))]
pub async fn create_lookup_table(
    State(state): State<Arc<AppState>>,
    Json(payload): Json<LookupTableRequest>,
) -> Result<ResponseData<LookupTableResponse>, ResponseError> {
    let (table, adm_status, labels) = payload
        .into_table(Uuid::now_v7())
        .bad_request("Validation error")?;
    let mut client = state.db_pool.get().await.ctx("get database connection")?;
    let source_kind = SourceKind::from(&table.source).to_string();
    let key_kind = KeyKind::from(&table.key).to_string();
    let source = table.source.to_json_value().ctx("serialize source")?;
    let key = table.key.to_json_value().ctx("serialize key")?;
    let status = adm_status as i16;
    let tx = client.transaction().await.ctx("start transaction")?;
    validate_bgp(&tx, &table).await?;
    let row = tx.query_one(
        &format!("INSERT INTO lookup_tables (lookup_table_id, name, type, adm_status, labels, last_updated, source, key_type, key) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING {COLUMNS}"),
        &[&table.id, &table.name, &source_kind, &status, &labels, &Utc::now(), &source, &key_kind, &key],
    ).await.ctx("create lookup table")?;
    let response = row_to_table(&row).ctx("parse lookup table")?;
    tx.commit().await.ctx("commit transaction")?;
    Ok(ResponseData::from_status(StatusCode::CREATED).with_data(response))
}
