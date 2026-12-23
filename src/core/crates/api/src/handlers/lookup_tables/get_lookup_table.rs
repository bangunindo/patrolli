// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use super::{COLUMNS, LookupTableResponse, not_found, row_to_table};
use crate::{
    error::ApiResultExt,
    response::{ResponseData, ResponseError},
    state::AppState,
};
use axum::{
    extract::{Path, State},
    http::StatusCode,
};
use std::sync::Arc;
use uuid::Uuid;

/// Get a lookup table definition
#[utoipa::path(get, path = "/lookup-tables/{lookup_table_id}",
    params(("lookup_table_id" = Uuid, Path, description = "Lookup table UUID")),
    responses((status = 200, description = "Lookup table", body = ResponseData<LookupTableResponse>),
              (status = 401, description = "Unauthenticated", body = ResponseError),
              (status = 403, description = "Permission denied", body = ResponseError),
              (status = 404, description = "Lookup table not found", body = ResponseError),
              (status = 500, description = "Internal server error", body = ResponseError)),
    tag = "lookup_tables", security(("bearerAuth" = [])))]
pub async fn get_lookup_table(
    State(state): State<Arc<AppState>>,
    Path(id): Path<Uuid>,
) -> Result<ResponseData<LookupTableResponse>, ResponseError> {
    let client = state.db_pool.get().await.ctx("get database connection")?;
    let row = client
        .query_opt(
            &format!("SELECT {COLUMNS} FROM lookup_tables WHERE lookup_table_id = $1"),
            &[&id],
        )
        .await
        .ctx("query lookup table")?
        .ok_or_else(|| not_found(id))?;
    Ok(ResponseData::from_status(StatusCode::OK)
        .with_data(row_to_table(&row).ctx("parse lookup table")?))
}
