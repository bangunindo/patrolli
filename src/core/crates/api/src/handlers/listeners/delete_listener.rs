// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use crate::authorization::require;
use crate::error::ApiResultExt;
use crate::response::{ResponseData, ResponseError};
use crate::state::AppState;
use axum::Extension;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use patrolli::authz::{Action, Actor, Resource};
use patrolli::config::lookup_table::SourceKind;
use patrolli::db::schema::{Items, Listeners, LookupTables};
use sea_query::extension::postgres::PgExpr;
use sea_query::{Expr, ExprTrait, LockType, PostgresQueryBuilder, Query as DbQuery};
use sea_query_postgres::PostgresBinder;
use std::sync::Arc;
use uuid::Uuid;

type DeleteListenerResponse = ();

/// Delete a listener
#[utoipa::path(
    delete,
    path = "/listeners/{listener_id}",
    params(
        ("listener_id" = Uuid, Path, description = "Listener UUID")
    ),
    responses(
        (status = 204, description = "Listener deleted", body = ResponseData<DeleteListenerResponse>),
        (status = 401, description = "Unauthenticated", body = ResponseError),
        (status = 403, description = "Account disabled or permission denied", body = ResponseError),
        (status = 404, description = "Listener not found", body = ResponseError),
        (status = 409, description = "Listener is used by a lookup table", body = ResponseError),
        (status = 500, description = "Internal server error", body = ResponseError)
    ),
    tag = "listeners",
    security(
        ("bearerAuth" = [])
    )
)]
pub async fn delete_listener(
    State(state): State<Arc<AppState>>,
    Extension(actor): Extension<Actor>,
    Path(listener_id): Path<Uuid>,
) -> Result<ResponseData<DeleteListenerResponse>, ResponseError> {
    let mut client = state.db_pool.get().await.ctx("get database connection")?;

    let tx = client.transaction().await.ctx("start transaction")?;

    // get listener
    let mut query = DbQuery::select();
    query
        .column(Listeners::ListenerId)
        .from(Listeners::Table)
        .and_where(Expr::col(Listeners::ListenerId).eq(listener_id))
        // Serialize deletion with lookup table assignment validation.
        .lock(LockType::Update);

    let (sql, values) = query.build_postgres(PostgresQueryBuilder);
    let row_opt = tx
        .query_opt(sql.as_str(), &values.as_params())
        .await
        .ctx("query listener")?;

    if row_opt.is_none() {
        return Err(ResponseError::from_status(StatusCode::NOT_FOUND)
            .with_title("Listener not found")
            .with_detail(format!("Listener with id {} not found", listener_id)));
    }

    let (sql, values) = DbQuery::select()
        .column(LookupTables::LookupTableId)
        .from(LookupTables::Table)
        .and_where(Expr::col(LookupTables::Type).eq(SourceKind::Bgp.to_string()))
        .and_where(
            Expr::col(LookupTables::Source)
                .cast_json_field("listener")
                .eq(listener_id.to_string()),
        )
        .limit(1)
        .build_postgres(PostgresQueryBuilder);
    if tx
        .query_opt(&sql, &values.as_params())
        .await
        .ctx("check lookup table listener references")?
        .is_some()
    {
        return Err(ResponseError::from_status(StatusCode::CONFLICT)
            .with_title("Listener is in use")
            .with_detail(
                "Remove or reassign lookup tables using this listener before deleting it",
            ));
    }

    // set items with listener_id to null
    let mut query = DbQuery::update();
    query
        .table(Items::Table)
        .value(Items::ListenerId, None as Option<Uuid>)
        .and_where(Expr::col((Items::Table, Items::ListenerId)).eq(listener_id));

    let (sql, values) = query.build_postgres(PostgresQueryBuilder);
    let detached = tx
        .execute(sql.as_str(), &values.as_params())
        .await
        .ctx("update items")?;
    if detached > 0 {
        // A denied detach must roll back before the listener deletion can commit.
        require(&actor, Action::ConfigEdit, Resource::Global)?;
    }

    // delete listener
    let mut query = DbQuery::delete();
    query
        .from_table(Listeners::Table)
        .and_where(Expr::col(Listeners::ListenerId).eq(listener_id));

    let (sql, values) = query.build_postgres(PostgresQueryBuilder);
    let _ = tx
        .execute(sql.as_str(), &values.as_params())
        .await
        .ctx("delete listener")?;

    tx.commit().await.ctx("commit transaction")?;

    Ok(ResponseData::from_status(StatusCode::NO_CONTENT))
}
