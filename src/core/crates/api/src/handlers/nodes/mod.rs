// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

pub mod get_node_links;
pub mod list_nodes;

pub use get_node_links::get_node_links;
pub use list_nodes::list_nodes;

use utoipa::OpenApi;

#[derive(OpenApi)]
#[openapi(
    paths(list_nodes::list_nodes, get_node_links::get_node_links),
    components(schemas(
        list_nodes::ResponseClusterNode,
        list_nodes::ListNodesResponse,
        list_nodes::NodeStatus,
        get_node_links::NodeLink
    ))
)]
pub struct NodesHandler;
