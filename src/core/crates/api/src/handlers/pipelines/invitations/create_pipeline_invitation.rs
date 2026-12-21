// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use crate::error::ApiResultExt;
use crate::handlers::pipelines::invitations::PipelineInvitation;
use crate::handlers::pipelines::{authorize_pipeline_write, lock_pipeline_recipient};
use crate::response::{ResponseData, ResponseError};
use crate::state::AppState;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::{Extension, Json};
use patrolli::authz::{Action, Actor};
use patrolli::db::schema::PipelineUserRoles;
use sea_query::{OnConflict, PostgresQueryBuilder, Query};
use sea_query_postgres::PostgresBinder;
use std::sync::Arc;
use uuid::Uuid;

/// Invite a local account as an Editor or Viewer, without replacing an existing invitation.
#[utoipa::path(
    post,
    path = "/pipelines/{pipeline_id}/invitations",
    params(("pipeline_id" = Uuid, Path, description = "Pipeline UUID")),
    request_body = PipelineInvitation,
    responses(
        (status = 201, description = "Invitation added", body = ResponseData<PipelineInvitation>),
        (status = 401, description = "Authentication required", body = ResponseError),
        (status = 403, description = "Inviting users is not permitted", body = ResponseError),
        (status = 404, description = "Pipeline or recipient not found", body = ResponseError),
        (status = 409, description = "The recipient is the owner or already has an invitation", body = ResponseError),
        (status = 422, description = "Invalid invitation request"),
        (status = 500, description = "Internal server error", body = ResponseError)
    ),
    tag = "pipelines",
    security(("bearerAuth" = []))
)]
pub async fn create_pipeline_invitation(
    State(state): State<Arc<AppState>>,
    Extension(actor): Extension<Actor>,
    Path(pipeline_id): Path<Uuid>,
    Json(invitation): Json<PipelineInvitation>,
) -> Result<ResponseData<PipelineInvitation>, ResponseError> {
    let mut client = state.db_pool.get().await.ctx("get database connection")?;
    let tx = client.transaction().await.ctx("start transaction")?;
    let recipient_exists = lock_pipeline_recipient(&tx, invitation.user_id).await?;
    let (pipeline, _) =
        authorize_pipeline_write(&tx, pipeline_id, &actor, Action::PipelinesInvite).await?;
    if !recipient_exists {
        return Err(ResponseError::from_status(StatusCode::NOT_FOUND)
            .with_title("Invitation recipient not found"));
    }
    if pipeline.owner_user_id == Some(invitation.user_id) {
        return Err(ResponseError::from_status(StatusCode::CONFLICT)
            .with_title("Pipeline owner does not need an invitation"));
    }

    let (sql, values) = Query::insert()
        .into_table(PipelineUserRoles::Table)
        .columns([
            PipelineUserRoles::PipelineId,
            PipelineUserRoles::UserId,
            PipelineUserRoles::Role,
        ])
        .values_panic([
            pipeline_id.into(),
            invitation.user_id.into(),
            invitation.role.as_str().into(),
        ])
        .on_conflict(
            OnConflict::columns([PipelineUserRoles::PipelineId, PipelineUserRoles::UserId])
                .do_nothing()
                .to_owned(),
        )
        .build_postgres(PostgresQueryBuilder);
    if tx
        .execute(&sql, &values.as_params())
        .await
        .ctx("insert pipeline invitation")?
        == 0
    {
        return Err(ResponseError::from_status(StatusCode::CONFLICT)
            .with_title("Invitation already exists"));
    }

    tx.commit().await.ctx("commit transaction")?;
    Ok(ResponseData::from_status(StatusCode::CREATED).with_data(invitation))
}
