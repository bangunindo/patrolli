// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use crate::{error::ApiResultExt, response::ResponseError};
use axum::http::StatusCode;
use patrolli::config::{
    listener::ListenerKind,
    lookup_table::{LookupTable, Source, SourceKind},
};
use patrolli::db::schema::{Listeners, LookupTables};
use sea_query::extension::postgres::PgExpr;
use sea_query::{Expr, ExprTrait, LockType, PostgresQueryBuilder, Query as DbQuery};
use sea_query_postgres::PostgresBinder;

pub(super) async fn validate_bgp(
    tx: &deadpool_postgres::Transaction<'_>,
    table: &LookupTable,
) -> Result<(), ResponseError> {
    let Source::Bgp(bgp) = &table.source else {
        return Ok(());
    };
    let (sql, values) = DbQuery::select()
        .column(Listeners::Type)
        .from(Listeners::Table)
        .and_where(Expr::col(Listeners::ListenerId).eq(bgp.listener))
        .and_where(Expr::col(Listeners::Type).eq(ListenerKind::Bgp.to_string()))
        .lock(LockType::Update)
        .build_postgres(PostgresQueryBuilder);
    let listener = tx
        .query_opt(&sql, &values.as_params())
        .await
        .ctx("query BGP listener")?;
    if listener.is_none() {
        return Err(ResponseError::from_status(StatusCode::BAD_REQUEST)
            .with_title("Validation error")
            .with_detail("source.listener must name a BGP listener"));
    }
    let (sql, values) = DbQuery::select()
        .column(LookupTables::LookupTableId)
        .from(LookupTables::Table)
        .and_where(Expr::col(LookupTables::Type).eq(SourceKind::Bgp.to_string()))
        .and_where(
            Expr::col(LookupTables::Source)
                .cast_json_field("listener")
                .eq(bgp.listener.to_string()),
        )
        .and_where(Expr::col(LookupTables::LookupTableId).ne(table.id))
        .build_postgres(PostgresQueryBuilder);
    let claimed = tx
        .query_opt(&sql, &values.as_params())
        .await
        .ctx("check BGP listener assignment")?;
    if claimed.is_some() {
        return Err(ResponseError::from_status(StatusCode::CONFLICT)
            .with_title("Listener already assigned")
            .with_detail("A BGP listener can only feed one lookup table"));
    }
    Ok(())
}
