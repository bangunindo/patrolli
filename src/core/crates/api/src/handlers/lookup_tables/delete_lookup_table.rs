// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use super::types::not_found;
use crate::extract::ApiPath;
use crate::{
    error::ApiResultExt,
    response::{ResponseData, ResponseError},
    state::AppState,
};
use axum::{extract::State, http::StatusCode};
use patrolli::db::schema::LookupTables;
use sea_query::{Expr, ExprTrait, PostgresQueryBuilder, Query as DbQuery};
use sea_query_postgres::PostgresBinder;
use std::sync::Arc;
use uuid::Uuid;

/// Delete a lookup table definition
#[utoipa::path(delete, path = "/lookup-tables/{lookup_table_id}",
    params(("lookup_table_id" = Uuid, Path, description = "Lookup table UUID")),
    responses((status = 204, description = "Lookup table deleted"),
              (status = 400, description = "Invalid path parameters", body = ResponseError),
              (status = 401, description = "Unauthenticated", body = ResponseError),
              (status = 403, description = "Permission denied", body = ResponseError),
              (status = 404, description = "Lookup table not found", body = ResponseError),
              (status = 500, description = "Internal server error", body = ResponseError)),
    tag = "lookup_tables", security(("bearerAuth" = [])))]
pub async fn delete_lookup_table(
    State(state): State<Arc<AppState>>,
    ApiPath(id): ApiPath<Uuid>,
) -> Result<ResponseData<()>, ResponseError> {
    let client = state.db_pool.get().await.ctx("get database connection")?;
    let (sql, values) = DbQuery::delete()
        .from_table(LookupTables::Table)
        .and_where(Expr::col(LookupTables::LookupTableId).eq(id))
        .build_postgres(PostgresQueryBuilder);
    let affected = client
        .execute(&sql, &values.as_params())
        .await
        .ctx("delete lookup table")?;
    if affected == 0 {
        return Err(not_found(id));
    }
    Ok(ResponseData::from_status(StatusCode::NO_CONTENT))
}
