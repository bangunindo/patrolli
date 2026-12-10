// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use std::{sync::Arc, time::Duration};

use axum::{
    extract::{Path, State},
    http::StatusCode,
};
use patrolli_cluster::inter::ExecuteNowError;
use serde::Serialize;
use utoipa::ToSchema;
use uuid::Uuid;

use crate::authorization::require;
use crate::response::{ResponseData, ResponseError};
use crate::state::AppState;
use axum::Extension;
use patrolli::authz::{Action, Actor, Resource};

#[derive(Serialize, ToSchema)]
pub struct ExecuteNowResponse {
    pub item_id: Uuid,
    pub node_id: Uuid,
}

/// Schedule an item on its owning node's next tick, without waiting for completion.
#[utoipa::path(
    post,
    path = "/items/{item_id}/execute-now",
    params(
        ("item_id" = Uuid, Path, description = "Item UUID")
    ),
    responses(
        (status = 202, description = "Item scheduled for the next tick, not completed", body = ResponseData<ExecuteNowResponse>),
        (status = 400, description = "Invalid item UUID"),
        (status = 401, description = "Unauthenticated", body = ResponseError),
        (status = 403, description = "Account disabled or permission denied", body = ResponseError),
        (status = 404, description = "Item not found in any node's cache", body = ResponseError),
        (status = 409, description = "Item is already running", body = ResponseError),
        (status = 422, description = "Item is not schedulable", body = ResponseError),
        (status = 503, description = "Some nodes did not answer; error.data.failed_nodes contains the count", body = ResponseError)
    ),
    tag = "items",
    security(
        ("bearerAuth" = [])
    )
)]
pub async fn execute_now(
    State(state): State<Arc<AppState>>,
    Extension(actor): Extension<Actor>,
    Path(item_id): Path<Uuid>,
) -> Result<ResponseData<ExecuteNowResponse>, ResponseError> {
    require(&actor, Action::ConfigEdit, Resource::Global)?;
    match state
        .inter_comm
        .execute_now(item_id, Duration::from_secs(5))
        .await
    {
        Ok(node_id) => Ok(ResponseData::from_status(StatusCode::ACCEPTED)
            .with_data(ExecuteNowResponse { item_id, node_id })),
        Err(ExecuteNowError::NotFound) => {
            Err(ResponseError::from_status(StatusCode::NOT_FOUND).with_title("Item not found"))
        }
        Err(ExecuteNowError::AlreadyRunning) => {
            Err(ResponseError::from_status(StatusCode::CONFLICT)
                .with_title("Item is already running"))
        }
        Err(ExecuteNowError::NotSchedulable) => {
            Err(ResponseError::from_status(StatusCode::UNPROCESSABLE_ENTITY)
                .with_title("Item is not schedulable"))
        }
        Err(ExecuteNowError::Unreachable { failed_nodes }) => {
            Err(ResponseError::from_status(StatusCode::SERVICE_UNAVAILABLE)
                .with_title("Some nodes did not answer")
                .with_data(serde_json::json!({ "failed_nodes": failed_nodes })))
        }
    }
}
