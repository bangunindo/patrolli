// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use crate::error::ApiResultExt;
use crate::extract::ApiPath;
use crate::handlers::pipelines::{find_viewable_pipeline, parse_pipeline_role};
use crate::response::{ResponseData, ResponseError};
use crate::state::AppState;
use axum::Extension;
use axum::extract::State;
use axum::http::StatusCode;
use patrolli::authz::{Actor, PipelineRole};
use patrolli::db::schema::{PipelineUserRoles, Users};
use sea_query::{Expr, ExprTrait, Order, PostgresQueryBuilder, Query};
use sea_query_postgres::PostgresBinder;
use serde::Serialize;
use std::sync::Arc;
use tokio_postgres::IsolationLevel;
use utoipa::ToSchema;
use uuid::Uuid;

#[derive(Debug, Serialize, ToSchema)]
pub struct PipelineInvitationEntry {
    pub user_id: Uuid,
    pub username: String,
    #[schema(required = true)]
    pub display_name: Option<String>,
    pub role: PipelineRole,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct ListPipelineInvitationsResponse {
    pub invitations: Vec<PipelineInvitationEntry>,
}

/// List the Editor and Viewer invitations for a pipeline the caller can view.
#[utoipa::path(
    get,
    path = "/pipelines/{pipeline_id}/invitations",
    params(("pipeline_id" = Uuid, Path, description = "Pipeline UUID")),
    responses(
        (status = 200, description = "Pipeline invitations", body = ResponseData<ListPipelineInvitationsResponse>),
        (status = 400, description = "Invalid path parameters", body = ResponseError),
        (status = 401, description = "Authentication required", body = ResponseError),
        (status = 404, description = "Pipeline not found or not visible to the caller", body = ResponseError),
        (status = 500, description = "Internal server error", body = ResponseError)
    ),
    tag = "pipelines",
    security(("bearerAuth" = []))
)]
pub async fn list_pipeline_invitations(
    State(state): State<Arc<AppState>>,
    Extension(actor): Extension<Actor>,
    ApiPath(pipeline_id): ApiPath<Uuid>,
) -> Result<ResponseData<ListPipelineInvitationsResponse>, ResponseError> {
    let mut client = state.db_pool.get().await.ctx("get database connection")?;
    let tx = client
        .build_transaction()
        .isolation_level(IsolationLevel::RepeatableRead)
        .read_only(true)
        .start()
        .await
        .ctx("start invitation read snapshot")?;
    find_viewable_pipeline(&tx, pipeline_id, &actor).await?;

    let (sql, values) = Query::select()
        .columns([
            (Users::Table, Users::UserId),
            (Users::Table, Users::Username),
            (Users::Table, Users::DisplayName),
        ])
        .column((PipelineUserRoles::Table, PipelineUserRoles::Role))
        .from(PipelineUserRoles::Table)
        .inner_join(
            Users::Table,
            Expr::col((PipelineUserRoles::Table, PipelineUserRoles::UserId))
                .equals((Users::Table, Users::UserId)),
        )
        .and_where(Expr::col(PipelineUserRoles::PipelineId).eq(pipeline_id))
        .order_by((Users::Table, Users::Username), Order::Asc)
        .order_by((Users::Table, Users::UserId), Order::Asc)
        .build_postgres(PostgresQueryBuilder);
    let invitations = tx
        .query(&sql, &values.as_params())
        .await
        .ctx("list pipeline invitations")?
        .iter()
        .map(|row| {
            Ok(PipelineInvitationEntry {
                user_id: row.try_get(0)?,
                username: row.try_get(1)?,
                display_name: row.try_get(2)?,
                role: parse_pipeline_role(row.try_get(3)?)?,
            })
        })
        .collect::<anyhow::Result<Vec<_>>>()
        .ctx("read pipeline invitations")?;
    tx.commit().await.ctx("finish invitation read snapshot")?;

    Ok(ResponseData::from_status(StatusCode::OK)
        .with_data(ListPipelineInvitationsResponse { invitations }))
}
