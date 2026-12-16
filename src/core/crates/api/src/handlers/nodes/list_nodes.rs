// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use crate::authorization::require;
use crate::error::ApiResultExt;
use crate::response::{ResponseData, ResponseError};
use crate::state::AppState;
use axum::{Extension, extract::State, http::StatusCode};
use chrono::{DateTime, Utc};
use patrolli::authz::{Action, Actor, Resource};
use patrolli::config::cluster::NodeMetadata;
use patrolli::db::models::serialize_utc_as_local;
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use utoipa::ToSchema;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum NodeStatus {
    Inactive,     // 0
    Active,       // 1
    Initializing, // 2
    // 3, synthesized for cluster_standby_nodes rows, never stored in cluster_nodes
    Standby,
    Unknown, // else, just in case
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct ResponseClusterNode {
    pub node_id: Uuid,
    pub name: String,
    pub op_status: NodeStatus,
    pub is_leader: bool,
    #[serde(serialize_with = "serialize_utc_as_local")]
    pub last_heartbeat: DateTime<Utc>,
    pub metadata: NodeMetadata,
    pub host_count: i64,
    pub peer_node_fail_count: i64,
    pub peer_node_warning_count: i64,
    pub peer_node_ok_count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct ListNodesResponse {
    pub nodes: Vec<ResponseClusterNode>,
}

/// List all cluster nodes
///
/// Returns information about every node registered in the cluster
#[utoipa::path(
    get,
    path = "/nodes",
    responses(
        (status = 200, description = "List of cluster nodes", body = ResponseData<ListNodesResponse>),
        (status = 401, description = "Unauthorized", body = ResponseError),
        (status = 403, description = "Forbidden", body = ResponseError),
        (status = 500, description = "Internal server error", body = ResponseError)
    ),
    tag = "nodes",
    security(
        ("bearerAuth" = [])
    )
)]
pub async fn list_nodes(
    State(state): State<Arc<AppState>>,
    Extension(actor): Extension<Actor>,
) -> Result<ResponseData<ListNodesResponse>, ResponseError> {
    require(&actor, Action::ConfigView, Resource::Global)?;
    let client = state.db_pool.get().await.ctx("get database connection")?;

    let rows = client
        .query(
            r#"
            -- host count
            WITH host_counts AS (
                SELECT
                    monitored_by AS node_id,
                    COUNT(*) AS host_count
                FROM hosts
                GROUP BY monitored_by
            ),
            -- count peer links by status
            link_counts AS (
                SELECT
                    src_node_id,
                    COUNT(*) FILTER (
                        WHERE status NOT IN ('ok', 'version_skew')
                    ) AS failed_count,
                    COUNT(*) FILTER (
                        WHERE status = 'version_skew'
                    ) AS warning_count,
                    COUNT(*) FILTER (
                        WHERE status = 'ok'
                    ) AS ok_count
                FROM cluster_node_links
                GROUP BY src_node_id
            )
            SELECT
                n.node_id,
                n.name,
                n.op_status,
                n.is_leader,
                n.last_heartbeat,
                n.metadata,
                COALESCE(h.host_count, 0) AS host_count,
                COALESCE(l.failed_count, 0) AS failed_count,
                COALESCE(l.warning_count, 0) AS warning_count,
                COALESCE(l.ok_count, 0) AS ok_count
            FROM cluster_nodes n
            LEFT JOIN host_counts h ON h.node_id = n.node_id
            LEFT JOIN link_counts l ON l.src_node_id = n.node_id

            UNION ALL

            SELECT
                s.node_id,
                s.name,
                3::SMALLINT AS op_status,
                false AS is_leader,
                s.last_heartbeat,
                s.metadata,
                0::BIGINT AS host_count,
                0::BIGINT AS failed_count,
                0::BIGINT AS warning_count,
                0::BIGINT AS ok_count
            FROM cluster_standby_nodes s;
            "#,
            &[],
        )
        .await
        .ctx("query cluster_nodes")?;

    let nodes: Result<Vec<ResponseClusterNode>, Box<dyn std::error::Error>> = rows
        .iter()
        .map(|row| {
            let status = match row.try_get::<_, i16>(2)? {
                0 => NodeStatus::Inactive,
                1 => NodeStatus::Active,
                2 => NodeStatus::Initializing,
                3 => NodeStatus::Standby,
                _ => NodeStatus::Unknown,
            };

            let metadata: serde_json::Value = row.try_get(5)?;
            let metadata: NodeMetadata = serde_json::from_value(metadata)?;

            Ok(ResponseClusterNode {
                node_id: row.try_get(0)?,
                name: row.try_get(1)?,
                op_status: status,
                is_leader: row.try_get(3)?,
                last_heartbeat: row.try_get(4)?,
                metadata,
                host_count: row.try_get(6)?,
                peer_node_fail_count: row.try_get(7)?,
                peer_node_warning_count: row.try_get(8)?,
                peer_node_ok_count: row.try_get(9)?,
            })
        })
        .collect();

    let nodes = nodes.ctx("parse cluster node rows")?;
    Ok(ResponseData::from_status(StatusCode::OK).with_data(ListNodesResponse { nodes }))
}
