// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use crate::error::ApiResultExt;
use crate::handlers::pipelines::authorize_pipeline_write;
use crate::handlers::pipelines::invitations::invitation_not_found;
use crate::response::{ResponseData, ResponseError};
use crate::state::AppState;
use axum::Extension;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use patrolli::authz::{Action, Actor};
use patrolli::db::schema::PipelineUserRoles;
use sea_query::{Expr, ExprTrait, PostgresQueryBuilder, Query};
use sea_query_postgres::PostgresBinder;
use std::sync::Arc;
use uuid::Uuid;

/// Revoke an existing pipeline invitation.
#[utoipa::path(
    delete,
    path = "/pipelines/{pipeline_id}/invitations/{user_id}",
    params(
        ("pipeline_id" = Uuid, Path, description = "Pipeline UUID"),
        ("user_id" = Uuid, Path, description = "Recipient UUID")
    ),
    responses(
        (status = 204, description = "Invitation removed"),
        (status = 401, description = "Authentication required", body = ResponseError),
        (status = 403, description = "Revoking invitations is not permitted", body = ResponseError),
        (status = 404, description = "Pipeline or invitation not found", body = ResponseError),
        (status = 500, description = "Internal server error", body = ResponseError)
    ),
    tag = "pipelines",
    security(("bearerAuth" = []))
)]
pub async fn delete_pipeline_invitation(
    State(state): State<Arc<AppState>>,
    Extension(actor): Extension<Actor>,
    Path((pipeline_id, user_id)): Path<(Uuid, Uuid)>,
) -> Result<ResponseData<()>, ResponseError> {
    let mut client = state.db_pool.get().await.ctx("get database connection")?;
    let tx = client.transaction().await.ctx("start transaction")?;
    authorize_pipeline_write(&tx, pipeline_id, &actor, Action::PipelinesManageInvitations).await?;

    let (sql, values) = Query::delete()
        .from_table(PipelineUserRoles::Table)
        .and_where(Expr::col(PipelineUserRoles::PipelineId).eq(pipeline_id))
        .and_where(Expr::col(PipelineUserRoles::UserId).eq(user_id))
        .build_postgres(PostgresQueryBuilder);
    if tx
        .execute(&sql, &values.as_params())
        .await
        .ctx("delete pipeline invitation")?
        == 0
    {
        return Err(invitation_not_found());
    }

    tx.commit().await.ctx("commit transaction")?;
    Ok(ResponseData::from_status(StatusCode::NO_CONTENT))
}
