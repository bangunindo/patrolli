// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use crate::error::ApiResultExt;
use crate::extract::ApiPath;
use crate::response::{ResponseData, ResponseError};
use crate::state::AppState;
use axum::{extract::State, http::StatusCode};
use chrono::{DateTime, Utc};
use patrolli::db::models::serialize_utc_as_local;
use serde::Serialize;
use std::sync::Arc;
use utoipa::ToSchema;
use uuid::Uuid;

#[derive(Debug, Serialize, ToSchema)]
pub struct NodeLink {
    pub src_node_id: Uuid,
    pub dst_node_id: Uuid,
    pub dst_address: String,
    pub status: String,
    pub reason: Option<String>,
    pub peer_version: Option<String>,
    #[serde(serialize_with = "serialize_utc_as_local")]
    pub state_since: DateTime<Utc>,
    pub dst_node_name: String,
    pub src_node_name: String,
}

/// List the outgoing links last observed by a node.
///
/// Link observations are trustworthy only while the source node is active
/// and its heartbeat is recent. An empty list can also mean no links exist.
#[utoipa::path(
    get,
    path = "/nodes/{id}/links",
    params(("id" = Uuid, Path, description = "Source node UUID")),
    responses(
        (status = 200, description = "Outgoing links", body = ResponseData<Vec<NodeLink>>),
        (status = 400, description = "Invalid path parameters", body = ResponseError),
        (status = 401, description = "Unauthorized", body = ResponseError),
        (status = 403, description = "Forbidden", body = ResponseError),
        (status = 500, description = "Internal server error", body = ResponseError)
    ),
    tag = "nodes",
    security(("bearerAuth" = []))
)]
pub async fn get_node_links(
    State(state): State<Arc<AppState>>,
    ApiPath(id): ApiPath<Uuid>,
) -> Result<ResponseData<Vec<NodeLink>>, ResponseError> {
    let client = state.db_pool.get().await.ctx("get database connection")?;
    let rows = client.query(
        "SELECT  src_node_id, dst_node_id, dst_address, status, reason, peer_version, state_since, src.name as src_node_name, dst.name as dst_node_name \
         FROM cluster_node_links
         INNER JOIN cluster_nodes as src on src.node_id = src_node_id
         INNER JOIN cluster_nodes as dst on dst.node_id = dst_node_id
         WHERE src_node_id = $1 ORDER BY dst_node_id",
        &[&id],
    ).await.ctx("query node links")?;
    let links = rows
        .iter()
        .map(|row| {
            Ok(NodeLink {
                src_node_id: row.try_get("src_node_id")?,
                dst_node_id: row.try_get("dst_node_id")?,
                dst_address: row.try_get("dst_address")?,
                status: row.try_get("status")?,
                reason: row.try_get("reason")?,
                peer_version: row.try_get("peer_version")?,
                state_since: row.try_get("state_since")?,
                dst_node_name: row.try_get("dst_node_name")?,
                src_node_name: row.try_get("src_node_name")?,
            })
        })
        .collect::<Result<Vec<_>, tokio_postgres::Error>>()
        .ctx("parse node links")?;
    Ok(ResponseData::from_status(StatusCode::OK).with_data(links))
}
