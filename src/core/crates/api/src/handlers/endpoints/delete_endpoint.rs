// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use crate::authorization::require;
use crate::error::ApiResultExt;
use crate::extract::ApiPath;
use crate::response::{ResponseData, ResponseError};
use crate::state::AppState;
use axum::http::StatusCode;
use axum::{Extension, extract::State};
use patrolli::authz::{Action, Actor, Resource};
use patrolli::db::schema::{HostEndpoints, Items};
use sea_query::{Expr, ExprTrait, LockType, PostgresQueryBuilder, Query as DbQuery};
use sea_query_postgres::PostgresBinder;
use std::sync::Arc;
use uuid::Uuid;

type DeleteEndpointResponse = ();

/// Delete an endpoint
#[utoipa::path(
    delete,
    path = "/endpoints/{endpoint_id}",
    params(
        ("endpoint_id" = Uuid, Path, description = "Endpoint UUID")
    ),
    responses(
        (status = 204, description = "Endpoint deleted", body = ResponseData<DeleteEndpointResponse>),
        (status = 400, description = "Invalid path parameters", body = ResponseError),
        (status = 401, description = "Unauthenticated", body = ResponseError),
        (status = 403, description = "Account disabled or permission denied", body = ResponseError),
        (status = 404, description = "Endpoint not found", body = ResponseError),
        (status = 500, description = "Internal server error", body = ResponseError)
    ),
    tag = "endpoints",
    security(
        ("bearerAuth" = [])
    )
)]
pub async fn delete_endpoint(
    State(state): State<Arc<AppState>>,
    Extension(actor): Extension<Actor>,
    ApiPath(endpoint_id): ApiPath<Uuid>,
) -> Result<ResponseData<DeleteEndpointResponse>, ResponseError> {
    let mut client = state.db_pool.get().await.ctx("get database connection")?;

    let tx = client.transaction().await.ctx("start transaction")?;

    // get endpoint
    let mut query = DbQuery::select();
    query
        .column(HostEndpoints::EndpointId)
        .from(HostEndpoints::Table)
        .and_where(Expr::col(HostEndpoints::EndpointId).eq(endpoint_id))
        .lock(LockType::Update);

    let (sql, values) = query.build_postgres(PostgresQueryBuilder);
    let row_opt = tx
        .query_opt(sql.as_str(), &values.as_params())
        .await
        .ctx("query endpoint")?;

    if row_opt.is_none() {
        return Err(ResponseError::from_status(StatusCode::NOT_FOUND)
            .with_title("Endpoint not found")
            .with_detail(format!("Endpoint with id {} not found", endpoint_id)));
    }

    // The endpoint lock also blocks new foreign-key attachments until this transaction ends.
    let (sql, values) = DbQuery::select()
        .column(Items::ItemId)
        .from(Items::Table)
        .and_where(Expr::col(Items::EndpointId).eq(endpoint_id))
        .limit(1)
        .build_postgres(PostgresQueryBuilder);
    if tx
        .query_opt(sql.as_str(), &values.as_params())
        .await
        .ctx("check endpoint items")?
        .is_some()
    {
        require(&actor, Action::ConfigEdit, Resource::Global)?;
    }

    // set items with endpoint_id to null
    let mut query = DbQuery::update();
    query
        .table(Items::Table)
        .value(Items::EndpointId, None as Option<Uuid>)
        .and_where(Expr::col((Items::Table, Items::EndpointId)).eq(endpoint_id));

    let (sql, values) = query.build_postgres(PostgresQueryBuilder);
    tx.query(sql.as_str(), &values.as_params())
        .await
        .ctx("update items")?;

    // delete endpoint
    let mut query = DbQuery::delete();
    query
        .from_table(HostEndpoints::Table)
        .and_where(Expr::col(HostEndpoints::EndpointId).eq(endpoint_id));

    let (sql, values) = query.build_postgres(PostgresQueryBuilder);
    let _ = tx
        .execute(sql.as_str(), &values.as_params())
        .await
        .ctx("delete endpoint")?;

    tx.commit().await.ctx("commit transaction")?;

    Ok(ResponseData::from_status(StatusCode::NO_CONTENT))
}
