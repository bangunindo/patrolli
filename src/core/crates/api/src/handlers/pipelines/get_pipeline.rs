// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use crate::error::ApiResultExt;
use crate::extract::ApiPath;
use crate::handlers::pipelines::{PipelineDetail, find_viewable_pipeline, load_detail};
use crate::response::{ResponseData, ResponseError};
use crate::state::AppState;
use axum::Extension;
use axum::extract::State;
use axum::http::StatusCode;
use patrolli::authz::Actor;
use std::sync::Arc;
use uuid::Uuid;

/// Get a pipeline by ID
#[utoipa::path(
    get,
    path = "/pipelines/{pipeline_id}",
    params(
        ("pipeline_id" = Uuid, Path, description = "Pipeline UUID")
    ),
    responses(
        (status = 200, description = "Pipeline found", body = ResponseData<PipelineDetail>),
        (status = 400, description = "Invalid path parameters", body = ResponseError),
        (status = 404, description = "Pipeline not found or not visible to the caller", body = ResponseError),
        (status = 500, description = "Internal server error", body = ResponseError)
    ),
    tag = "pipelines",
    security(
        ("bearerAuth" = [])
    )
)]
pub async fn get_pipeline(
    State(state): State<Arc<AppState>>,
    Extension(actor): Extension<Actor>,
    ApiPath(pipeline_id): ApiPath<Uuid>,
) -> Result<ResponseData<PipelineDetail>, ResponseError> {
    let client = state.db_pool.get().await.ctx("get database connection")?;
    let pipeline = find_viewable_pipeline(&*client, pipeline_id, &actor).await?;
    let detail = load_detail(&*client, pipeline).await?;

    Ok(ResponseData::from_status(StatusCode::OK).with_data(detail))
}
