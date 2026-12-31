// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use crate::error::ApiResultExt;
use crate::extract::ApiPath;
use crate::handlers::pipelines::authorize_pipeline_write;
use crate::handlers::pipelines::runtime::{delete_processors, owned_processor_ids};
use crate::response::{ResponseData, ResponseError};
use crate::state::AppState;
use axum::Extension;
use axum::extract::State;
use axum::http::StatusCode;
use patrolli::authz::{Action, Actor};
use patrolli::db::schema::Pipelines;
use sea_query::{Expr, ExprTrait, PostgresQueryBuilder, Query as DbQuery};
use sea_query_postgres::PostgresBinder;
use std::sync::Arc;
use uuid::Uuid;

type DeletePipelineResponse = ();

/// Delete a pipeline
///
/// Requires pipeline ownership or the `pipelines:delete` grant for all pipelines.
#[utoipa::path(
    delete,
    path = "/pipelines/{pipeline_id}",
    params(
        ("pipeline_id" = Uuid, Path, description = "Pipeline UUID")
    ),
    responses(
        (status = 204, description = "Pipeline deleted", body = ResponseData<DeletePipelineResponse>),
        (status = 400, description = "Invalid path parameters", body = ResponseError),
        (status = 403, description = "Pipeline deletion not permitted", body = ResponseError),
        (status = 404, description = "Pipeline not found or not visible to the caller", body = ResponseError),
        (status = 500, description = "Internal server error", body = ResponseError)
    ),
    tag = "pipelines",
    security(
        ("bearerAuth" = [])
    )
)]
pub async fn delete_pipeline(
    State(state): State<Arc<AppState>>,
    Extension(actor): Extension<Actor>,
    ApiPath(pipeline_id): ApiPath<Uuid>,
) -> Result<ResponseData<DeletePipelineResponse>, ResponseError> {
    let mut client = state.db_pool.get().await.ctx("get database connection")?;
    let tx = client.transaction().await.ctx("start transaction")?;

    authorize_pipeline_write(&tx, pipeline_id, &actor, Action::PipelinesDelete).await?;

    // collect processors before the nodes that reference them are gone
    let processor_ids = owned_processor_ids(&tx, pipeline_id)
        .await
        .ctx("query owned processors")?;

    // delete pipeline, canvases and nodes go with it
    let (sql, values) = DbQuery::delete()
        .from_table(Pipelines::Table)
        .and_where(Expr::col(Pipelines::PipelineId).eq(pipeline_id))
        .build_postgres(PostgresQueryBuilder);
    tx.execute(sql.as_str(), &values.as_params())
        .await
        .ctx("delete pipeline")?;

    // delete its processors and their runtime edges
    delete_processors(&tx, &processor_ids)
        .await
        .ctx("delete processors")?;

    tx.commit().await.ctx("commit transaction")?;

    Ok(ResponseData::from_status(StatusCode::NO_CONTENT))
}
