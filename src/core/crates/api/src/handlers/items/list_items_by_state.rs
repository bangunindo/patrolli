// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use super::list_items::{ListItemResponseInner, fetch_rows, list_columns};
use crate::OrderByDirection;
use crate::authorization::require;
use crate::error::ApiResultExt;
use crate::response::{ResponseData, ResponseError};
use crate::state::AppState;
use axum::Extension;
use axum::{extract::State, http::StatusCode};
use axum_extra::extract::Query as ApiQuery;
use patrolli::authz::{Action, Actor, Resource};
use patrolli::cache::item::{ItemState, StateQuery};
use patrolli::config::item::ItemKind;
use patrolli::db::query::{ItemColumn, ItemParams};
use sea_query::ExprTrait;
use sea_query::extension::postgres::PgFunc;
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use std::time::Duration;
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

/// The largest `limit` the list takes.
const MAX_LIMIT: u64 = 10_000;
/// How far `offset + limit` may reach. Every node has to send that many ids,
/// so past it the caller pages with `after_item_id`.
const MAX_DEPTH: u64 = 100_000;
/// How long each node gets to answer.
const TIMEOUT: Duration = Duration::from_secs(5);

/// Only what a node can filter on: it holds the items as the monitors run
/// them, not their database rows. The order is always by item ID.
#[derive(Clone, Debug, Deserialize, IntoParams, ToSchema)]
#[into_params(parameter_in = Query)]
pub struct ListItemByStateParams {
    /// Return the items that are in one of these states right now: the state their statistics
    /// show, `stale` included.
    pub states: Vec<ItemState>,
    /// If specified, only ask the node with this ID.
    pub monitored_by: Option<Uuid>,
    pub item_ids: Option<Vec<Uuid>>,
    /// Matches a part of the resolved name, whatever the case.
    pub name: Option<String>,
    /// If specified, only return items of the specified host IDs.
    pub host_ids: Option<Vec<Uuid>>,
    /// If specified, only return items that are associated with the specified endpoint IDs
    pub endpoint_ids: Option<Vec<Uuid>>,
    /// If specified, only return items that are associated with the specified listener IDs
    pub listener_ids: Option<Vec<Uuid>>,
    /// If specified, only return items that outputs to the specified processor ID
    pub processor_id: Option<Uuid>,
    /// If specified, only return items that are of the specified types
    pub types: Option<Vec<ItemKind>>,
    #[serde(default = "default_limit")]
    #[param(minimum = 1, maximum = 10000)]
    pub limit: u64,
    /// `offset + limit` cannot exceed 100000. Page with `after_item_id` to go further.
    #[serde(default)]
    #[param(maximum = 99999)]
    pub offset: u64,
    /// The direction of the item IDs.
    #[serde(default)]
    pub order_dir: OrderByDirection,
    /// Return the items that follow this item ID in the requested direction, instead of
    /// skipping `offset` items. Take it from `next_after_item_id` of the page before. Cannot
    /// be combined with a non-zero `offset`.
    pub after_item_id: Option<Uuid>,
}

fn default_limit() -> u64 {
    20
}

#[derive(Clone, Serialize, Deserialize, ToSchema)]
pub struct ListItemByStateResponse {
    /// Short of `limit` before the last page when a node still holds an item the database
    /// no longer has.
    pub items: Vec<ListItemResponseInner>,
    /// Every match on the nodes that answered, paging left aside.
    pub total: u32,
    /// Nodes that did not answer. Their items are missing from `items` and `total`.
    pub unreachable_nodes: Vec<Uuid>,
    /// Pass as `after_item_id` to get the next page; null when this is the last one.
    pub next_after_item_id: Option<Uuid>,
}

fn bad_request(detail: &'static str) -> ResponseError {
    ResponseError::from_status(StatusCode::BAD_REQUEST)
        .with_title("Invalid item state query")
        .with_detail(detail)
}

/// What the nodes are asked, or the 400 for a request out of bounds.
fn state_query(params: &ListItemByStateParams) -> Result<StateQuery, ResponseError> {
    if params.states.is_empty() {
        return Err(bad_request("states is required"));
    }
    if !(1..=MAX_LIMIT).contains(&params.limit) {
        return Err(bad_request("limit must be between 1 and 10000"));
    }
    if params.after_item_id.is_some() && params.offset > 0 {
        return Err(bad_request("after_item_id and offset cannot be combined"));
    }
    if params.offset.saturating_add(params.limit) > MAX_DEPTH {
        return Err(bad_request(
            "offset + limit cannot exceed 100000, page with after_item_id instead",
        ));
    }
    Ok(StateQuery {
        states: params.states.clone(),
        item_ids: params.item_ids.clone().unwrap_or_default(),
        name: params.name.clone(),
        host_ids: params.host_ids.clone().unwrap_or_default(),
        endpoint_ids: params.endpoint_ids.clone().unwrap_or_default(),
        listener_ids: params.listener_ids.clone().unwrap_or_default(),
        processor_id: params.processor_id,
        kinds: params.types.clone().unwrap_or_default(),
        after: params.after_item_id,
        descending: matches!(params.order_dir, OrderByDirection::Desc),
        // One more than the page reaches, to know whether a page follows.
        limit: (params.offset + params.limit + 1) as usize,
    })
}

/// List items by their current state
///
/// Only the node that monitors an item knows its state, so this list is answered by the
/// nodes, not the database: they filter and order the items, and the database only supplies
/// the rows of the page. Items no node monitors (disabled items, template items, items of a
/// host no node is assigned to) are in no state and never match. `stats` is never filled.
#[utoipa::path(
	get,
	path = "/items/by-state",
	params(ListItemByStateParams),
	responses(
        (status = 401, description = "Unauthenticated", body = ResponseError),
        (status = 403, description = "Account disabled or permission denied", body = ResponseError),
		(status = 200, description = "List of items", body = ResponseData<ListItemByStateResponse>),
		(status = 400, description = "Query out of bounds", body = ResponseError),
		(status = 500, description = "Internal server error", body = ResponseError)
	),
	tag = "items",
    security(
        ("bearerAuth" = [])
    )
)]
pub async fn list_items_by_state(
    State(state): State<Arc<AppState>>,
    Extension(actor): Extension<Actor>,
    ApiQuery(params): ApiQuery<ListItemByStateParams>,
) -> Result<ResponseData<ListItemByStateResponse>, ResponseError> {
    require(&actor, Action::ConfigView, Resource::Global)?;
    let query = state_query(&params)?;
    // An empty `item_ids` matches nothing in the database's `IN ()`, but would
    // read as "no restriction" on the nodes.
    if params.item_ids.as_ref().is_some_and(Vec::is_empty) {
        return Ok(
            ResponseData::from_status(StatusCode::OK).with_data(ListItemByStateResponse {
                items: vec![],
                total: 0,
                unreachable_nodes: vec![],
                next_after_item_id: None,
            }),
        );
    }

    let found = state
        .inter_comm
        .items_by_state(query, params.monitored_by, TIMEOUT)
        .await;
    let limit = params.limit as usize;
    let mut page: Vec<Uuid> = found.ids.into_iter().skip(params.offset as usize).collect();
    let next_after_item_id = (page.len() > limit).then(|| page[limit - 1]);
    page.truncate(limit);

    let items = if page.is_empty() {
        vec![]
    } else {
        let client = state.db_pool.get().await.ctx("get database connection")?;
        let ids = sea_query::Value::Array(
            sea_query::ArrayType::Uuid,
            Some(Box::new(
                page.into_iter()
                    .map(|id| sea_query::Value::Uuid(Some(id)))
                    .collect(),
            )),
        );
        let mut query_params = ItemParams::new();
        query_params
            .with_columns(list_columns())
            .with_additional_filters(vec![ItemColumn::ItemId.eq(PgFunc::any(ids))])
            .with_order_bys(vec![(ItemColumn::ItemId.into(), params.order_dir.into())]);
        fetch_rows(&client, query_params).await?
    };

    Ok(
        ResponseData::from_status(StatusCode::OK).with_data(ListItemByStateResponse {
            items,
            total: u32::try_from(found.total).unwrap_or(u32::MAX),
            unreachable_nodes: found.unreachable_nodes,
            next_after_item_id,
        }),
    )
}
