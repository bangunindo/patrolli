// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use crate::error::ApiResultExt;
use crate::handlers::pipelines::authorize_pipeline_write;
use crate::handlers::pipelines::invitations::{PipelineInvitation, invitation_not_found};
use crate::response::{ResponseData, ResponseError};
use crate::state::AppState;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::{Extension, Json};
use patrolli::authz::{Action, Actor, PipelineRole};
use patrolli::db::schema::PipelineUserRoles;
use sea_query::{Expr, ExprTrait, PostgresQueryBuilder, Query};
use sea_query_postgres::PostgresBinder;
use serde::Deserialize;
use std::sync::Arc;
use utoipa::ToSchema;
use uuid::Uuid;

#[derive(Debug, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct UpdatePipelineInvitationRequest {
    pub role: PipelineRole,
}

/// Change the role of an existing invitation. This operation does not add invitations.
#[utoipa::path(
    put,
    path = "/pipelines/{pipeline_id}/invitations/{user_id}",
    params(
        ("pipeline_id" = Uuid, Path, description = "Pipeline UUID"),
        ("user_id" = Uuid, Path, description = "Recipient UUID")
    ),
    request_body = UpdatePipelineInvitationRequest,
    responses(
        (status = 200, description = "Invitation updated", body = ResponseData<PipelineInvitation>),
        (status = 401, description = "Authentication required", body = ResponseError),
        (status = 403, description = "Changing invitations is not permitted", body = ResponseError),
        (status = 404, description = "Pipeline or invitation not found", body = ResponseError),
        (status = 422, description = "Invalid invitation request"),
        (status = 500, description = "Internal server error", body = ResponseError)
    ),
    tag = "pipelines",
    security(("bearerAuth" = []))
)]
pub async fn update_pipeline_invitation(
    State(state): State<Arc<AppState>>,
    Extension(actor): Extension<Actor>,
    Path((pipeline_id, user_id)): Path<(Uuid, Uuid)>,
    Json(payload): Json<UpdatePipelineInvitationRequest>,
) -> Result<ResponseData<PipelineInvitation>, ResponseError> {
    let mut client = state.db_pool.get().await.ctx("get database connection")?;
    let tx = client.transaction().await.ctx("start transaction")?;
    authorize_pipeline_write(&tx, pipeline_id, &actor, Action::PipelinesManageInvitations).await?;

    let (sql, values) = Query::update()
        .table(PipelineUserRoles::Table)
        .value(PipelineUserRoles::Role, payload.role.as_str())
        .value(PipelineUserRoles::LastUpdated, Expr::current_timestamp())
        .and_where(Expr::col(PipelineUserRoles::PipelineId).eq(pipeline_id))
        .and_where(Expr::col(PipelineUserRoles::UserId).eq(user_id))
        .build_postgres(PostgresQueryBuilder);
    if tx
        .execute(&sql, &values.as_params())
        .await
        .ctx("update pipeline invitation")?
        == 0
    {
        return Err(invitation_not_found());
    }

    tx.commit().await.ctx("commit transaction")?;
    Ok(
        ResponseData::from_status(StatusCode::OK).with_data(PipelineInvitation {
            user_id,
            role: payload.role,
        }),
    )
}
