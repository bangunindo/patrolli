// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use crate::error::ApiResultExt;
use crate::extract::{ApiJson, ApiPath};
use crate::handlers::pipelines::{authorize_pipeline_write, lock_pipeline_recipients};
use crate::response::{ResponseData, ResponseError};
use crate::state::AppState;
use axum::Extension;
use axum::extract::State;
use axum::http::StatusCode;
use patrolli::authz::{Action, Actor};
use patrolli::db::schema::{PipelineUserRoles, Pipelines};
use sea_query::{Expr, ExprTrait, PostgresQueryBuilder, Query};
use sea_query_postgres::PostgresBinder;
use serde::Deserialize;
use std::sync::Arc;
use utoipa::ToSchema;
use uuid::Uuid;

#[derive(Debug, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct TransferPipelineOwnershipRequest {
    pub owner_user_id: Uuid,
}

/// Transfer a pipeline to a local account or assign a new owner to an unowned pipeline.
#[utoipa::path(
    put,
    path = "/pipelines/{pipeline_id}/owner",
    params(("pipeline_id" = Uuid, Path, description = "Pipeline UUID")),
    request_body = TransferPipelineOwnershipRequest,
    responses(
        (status = 204, description = "Pipeline owner set"),
        (status = 400, description = "Invalid path parameters or JSON syntax", body = ResponseError),
        (status = 401, description = "Authentication required", body = ResponseError),
        (status = 403, description = "Transferring ownership is not permitted", body = ResponseError),
        (status = 404, description = "Pipeline or new owner not found", body = ResponseError),
        (status = 413, description = "Request body too large", body = ResponseError),
        (status = 415, description = "Expected application/json", body = ResponseError),
        (status = 422, description = "Invalid ownership transfer request", body = ResponseError),
        (status = 500, description = "Internal server error", body = ResponseError)
    ),
    tag = "pipelines",
    security(("bearerAuth" = []))
)]
pub async fn transfer_pipeline_ownership(
    State(state): State<Arc<AppState>>,
    Extension(actor): Extension<Actor>,
    ApiPath(pipeline_id): ApiPath<Uuid>,
    ApiJson(payload): ApiJson<TransferPipelineOwnershipRequest>,
) -> Result<ResponseData<()>, ResponseError> {
    let mut client = state.db_pool.get().await.ctx("get database connection")?;
    let tx = client.transaction().await.ctx("start transaction")?;

    let recipients = lock_pipeline_recipients(&tx, &[payload.owner_user_id]).await?;
    let (pipeline, _) =
        authorize_pipeline_write(&tx, pipeline_id, &actor, Action::PipelinesTransferOwnership)
            .await?;
    if !recipients.contains(&payload.owner_user_id) {
        return Err(ResponseError::from_status(StatusCode::NOT_FOUND)
            .with_title("New pipeline owner not found"));
    }

    if pipeline.owner_user_id != Some(payload.owner_user_id) {
        let (sql, values) = Query::update()
            .table(Pipelines::Table)
            .value(Pipelines::OwnerUserId, payload.owner_user_id)
            .value(Pipelines::LastUpdated, Expr::current_timestamp())
            .and_where(Expr::col(Pipelines::PipelineId).eq(pipeline_id))
            .build_postgres(PostgresQueryBuilder);
        tx.execute(&sql, &values.as_params())
            .await
            .ctx("set pipeline owner")?;

        let (sql, values) = Query::delete()
            .from_table(PipelineUserRoles::Table)
            .and_where(Expr::col(PipelineUserRoles::PipelineId).eq(pipeline_id))
            .and_where(Expr::col(PipelineUserRoles::UserId).eq(payload.owner_user_id))
            .build_postgres(PostgresQueryBuilder);
        tx.execute(&sql, &values.as_params())
            .await
            .ctx("remove new owner's invitation")?;
    }

    tx.commit().await.ctx("commit transaction")?;
    Ok(ResponseData::from_status(StatusCode::NO_CONTENT))
}
