// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use super::get_item::fetch_item;
use crate::OrderByDirection;
use crate::authorization::require;
use crate::error::ApiResultExt;
use crate::response::{ResponseData, ResponseError};
use crate::state::AppState;
use axum::{
    Extension,
    extract::{Path, Query, State},
    http::StatusCode,
};
use chrono::{DateTime, Utc};
use patrolli::authz::{Action, Actor, Resource};
use patrolli::cache::item::ip_stats::Snapshot;
use patrolli::config::item::{ItemKind, Listener, ListenerIpStats};
use patrolli::db::query::ItemColumn;
use serde::{Deserialize, Serialize};
use std::{net::IpAddr, sync::Arc, time::Duration};
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

#[derive(Default, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum IpStatsSort {
    Ip,
    FirstSeen,
    #[default]
    LastSeen,
    TotalRecords,
}

#[derive(Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
#[serde(deny_unknown_fields)]
pub struct IpStatsQuery {
    /// Page size (default 100).
    #[param(minimum = 1, maximum = 1000)]
    limit: Option<usize>,
    #[serde(default)]
    offset: usize,
    /// Defaults to last_seen.
    #[serde(default)]
    sort: IpStatsSort,
    /// Defaults to desc.
    order: Option<OrderByDirection>,
    /// Exact source address.
    #[param(value_type = Option<String>)]
    ip: Option<IpAddr>,
}

#[derive(Serialize, ToSchema)]
pub struct IpStatsEntry {
    #[schema(value_type = String)]
    ip: IpAddr,
    first_seen: DateTime<Utc>,
    last_seen: DateTime<Utc>,
    /// Sum of the currently retained counters, not a lifetime total.
    total_records: u64,
}

#[derive(Serialize, ToSchema)]
pub struct ItemIpStatsResponse {
    enabled: bool,
    /// Capacity per node.
    max_entries: Option<usize>,
    ttl: Option<u64>,
    /// Distinct addresses across responding nodes before filtering.
    tracked_ips: usize,
    total_evictions: u64,
    total_records_without_ip: u64,
    partial: bool,
    failed_nodes: Vec<Uuid>,
    /// Matches after filtering, before pagination.
    total: usize,
    entries: Vec<IpStatsEntry>,
}

fn page(
    config: Option<ListenerIpStats>,
    stats: Snapshot,
    failed_nodes: Vec<Uuid>,
    query: IpStatsQuery,
) -> Result<ItemIpStatsResponse, ResponseError> {
    let tracked_ips = stats.entries.len();
    let filter = query.ip.map(|ip| ip.to_canonical());
    let mut rows: Vec<_> = stats
        .entries
        .into_iter()
        .filter(|(ip, _)| filter.is_none_or(|f| *ip == f))
        .collect();
    rows.sort_unstable_by(|(ip, a), (other, b)| {
        let cmp = match query.sort {
            IpStatsSort::Ip => ip.cmp(other),
            IpStatsSort::FirstSeen => a.first_seen_ms.cmp(&b.first_seen_ms),
            IpStatsSort::LastSeen => a.last_seen_ms.cmp(&b.last_seen_ms),
            IpStatsSort::TotalRecords => a.total_records.cmp(&b.total_records),
        };
        let cmp = if matches!(query.order, Some(OrderByDirection::Asc)) {
            cmp
        } else {
            cmp.reverse()
        };
        cmp.then_with(|| ip.cmp(other))
    });
    let total = rows.len();
    let entries = rows
        .into_iter()
        .skip(query.offset)
        .take(query.limit.unwrap_or(100))
        .map(|(ip, e)| {
            Ok(IpStatsEntry {
                ip,
                first_seen: DateTime::from_timestamp_millis(e.first_seen_ms)
                    .ok_or_else(|| ResponseError::from_status(StatusCode::INTERNAL_SERVER_ERROR))?,
                last_seen: DateTime::from_timestamp_millis(e.last_seen_ms)
                    .ok_or_else(|| ResponseError::from_status(StatusCode::INTERNAL_SERVER_ERROR))?,
                total_records: e.total_records,
            })
        })
        .collect::<Result<_, ResponseError>>()?;
    Ok(ItemIpStatsResponse {
        enabled: config.is_some(),
        max_entries: config.map(|c| c.max_entries),
        ttl: config.map(|c| c.ttl),
        tracked_ips,
        total_evictions: stats.total_evictions,
        total_records_without_ip: stats.total_records_without_ip,
        partial: !failed_nodes.is_empty(),
        failed_nodes,
        total,
        entries,
    })
}

/// Recently observed source addresses for one listener item, merged across nodes.
#[utoipa::path(
    get, path = "/items/{item_id}/ip-stats",
    params(("item_id" = Uuid, Path, description = "Item UUID"), IpStatsQuery),
    responses(
        (status = 200, description = "Listener IP statistics", body = ResponseData<ItemIpStatsResponse>),
        (status = 400, description = "Invalid query or non-listener item", body = ResponseError),
        (status = 403, description = "Account disabled or permission denied", body = ResponseError),
        (status = 404, description = "Item not found", body = ResponseError),
        (status = 503, description = "No tracking node available", body = ResponseError),
        (status = 500, description = "Internal server error", body = ResponseError)
    ), tag = "items", security(("bearerAuth" = []))
)]
pub async fn get_item_ip_stats(
    State(state): State<Arc<AppState>>,
    Extension(actor): Extension<Actor>,
    Path(id): Path<Uuid>,
    query: Result<Query<IpStatsQuery>, axum::extract::rejection::QueryRejection>,
) -> Result<ResponseData<ItemIpStatsResponse>, ResponseError> {
    require(&actor, Action::ConfigView, Resource::Global)?;
    let Query(query) = query.bad_request("Invalid IP stats query")?;
    if query
        .limit
        .is_some_and(|limit| !(1..=1000).contains(&limit))
    {
        return Err(ResponseError::from_status(StatusCode::BAD_REQUEST)
            .with_title("limit must be between 1 and 1000"));
    }
    let row = fetch_item(
        &state,
        id,
        vec![ItemColumn::Type, ItemColumn::ResolvedConfig],
    )
    .await?;
    let kind: ItemKind = row
        .try_get::<_, &str>(ItemColumn::Type.as_str())
        .ctx("read item type")?
        .parse()
        .ctx("parse item type")?;
    if kind != ItemKind::Listener {
        return Err(ResponseError::from_status(StatusCode::BAD_REQUEST)
            .with_title("IP stats require a listener item"));
    }
    let config: serde_json::Value = row
        .try_get(ItemColumn::ResolvedConfig.as_str())
        .ctx("read resolved listener config")?;
    let config = serde_json::from_value::<Listener>(config)
        .ctx("parse listener config")?
        .ip_stats;
    let (stats, failed) = if config.is_some() {
        let (stats, failed) = state
            .inter_comm
            .item_ip_stats(id, Duration::from_secs(5))
            .await;
        let stats = stats.ok_or_else(|| {
            ResponseError::from_status(StatusCode::SERVICE_UNAVAILABLE)
                .with_title("No node has IP statistics for this item")
        })?;
        (stats, failed)
    } else {
        (Snapshot::default(), Vec::new())
    };
    Ok(ResponseData::from_status(StatusCode::OK).with_data(page(config, stats, failed, query)?))
}
