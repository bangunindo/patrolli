// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use crate::{error::ApiResultExt, response::ResponseError};
use axum::http::StatusCode;
use patrolli::config::lookup_table::SourceKind;
use patrolli::db::schema::LookupTables;
use sea_query::extension::postgres::PgExpr;
use sea_query::{Expr, ExprTrait, PostgresQueryBuilder, Query as DbQuery, SelectStatement};
use sea_query_postgres::PostgresBinder;
use uuid::Uuid;

pub(in crate::handlers) fn bgp_listener_references(listener_id: Uuid) -> SelectStatement {
    DbQuery::select()
        .column(LookupTables::LookupTableId)
        .from(LookupTables::Table)
        .and_where(Expr::col(LookupTables::Type).eq(SourceKind::Bgp.to_string()))
        .and_where(
            Expr::col(LookupTables::Source)
                .cast_json_field("listener")
                .eq(listener_id.to_string()),
        )
        .limit(1)
        .to_owned()
}

/// Call inside the transaction after locking the listener row for update.
pub(super) async fn ensure_listener_unused(
    tx: &deadpool_postgres::Transaction<'_>,
    listener_id: Uuid,
    detail: &str,
) -> Result<(), ResponseError> {
    let (sql, values) = bgp_listener_references(listener_id).build_postgres(PostgresQueryBuilder);
    if tx
        .query_opt(&sql, &values.as_params())
        .await
        .ctx("check lookup table listener references")?
        .is_some()
    {
        return Err(ResponseError::from_status(StatusCode::CONFLICT)
            .with_title("Listener is in use")
            .with_detail(detail));
    }
    Ok(())
}
