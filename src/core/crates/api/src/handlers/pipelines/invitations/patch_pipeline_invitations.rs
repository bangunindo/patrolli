// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use crate::error::ApiResultExt;
use crate::extract::{ApiJson, ApiPath};
use crate::handlers::pipelines::{authorize_pipeline_actions, lock_pipeline_recipients};
use crate::response::{ResponseData, ResponseError};
use crate::state::AppState;
use axum::Extension;
use axum::extract::State;
use axum::http::StatusCode;
use patrolli::authz::{Action, Actor, PipelineRole};
use serde::Deserialize;
use std::collections::HashSet;
use std::sync::Arc;
use tokio_postgres::Row;
use utoipa::ToSchema;
use uuid::Uuid;

#[derive(Debug, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct PipelineInvitationChange {
    pub user_id: Uuid,
    pub role: PipelineRole,
}

#[derive(Debug, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct PatchPipelineInvitationsRequest {
    #[serde(default)]
    pub add: Vec<PipelineInvitationChange>,
    #[serde(default)]
    pub update: Vec<PipelineInvitationChange>,
    #[serde(default)]
    pub remove: Vec<Uuid>,
}

impl PatchPipelineInvitationsRequest {
    fn user_ids(&self) -> Result<Vec<Uuid>, ResponseError> {
        let ids = self
            .add
            .iter()
            .chain(&self.update)
            .map(|entry| entry.user_id);
        let mut seen = HashSet::new();
        for user_id in ids.chain(self.remove.iter().copied()) {
            if !seen.insert(user_id) {
                return Err(ResponseError::from_status(StatusCode::BAD_REQUEST)
                    .with_title("Each recipient may appear only once")
                    .with_detail(user_id.to_string()));
            }
        }
        if seen.is_empty() {
            return Err(ResponseError::from_status(StatusCode::BAD_REQUEST)
                .with_title("At least one invitation change is required"));
        }
        Ok(seen.into_iter().collect())
    }
}

fn invitation_error(
    status: StatusCode,
    title: &str,
    operation: &str,
    user_id: Uuid,
) -> ResponseError {
    ResponseError::from_status(status)
        .with_title(title)
        .with_data(serde_json::json!({"operation": operation, "user_id": user_id}))
}

fn missing_result(rows: &[Row], requested: &[Uuid]) -> Result<Option<Uuid>, ResponseError> {
    let returned = rows
        .iter()
        .map(|row| row.try_get(0))
        .collect::<Result<HashSet<Uuid>, _>>()
        .ctx("read changed invitation recipients")?;
    Ok(requested.iter().copied().find(|id| !returned.contains(id)))
}

/// Apply explicit invitation changes in one transaction. Omitted users are unchanged.
#[utoipa::path(
    patch,
    path = "/pipelines/{pipeline_id}/invitations",
    params(("pipeline_id" = Uuid, Path, description = "Pipeline UUID")),
    request_body = PatchPipelineInvitationsRequest,
    responses(
        (status = 204, description = "All invitation changes applied"),
        (status = 400, description = "The batch is empty or repeats a recipient", body = ResponseError),
        (status = 401, description = "Authentication required", body = ResponseError),
        (status = 403, description = "One or more changes are not permitted", body = ResponseError),
        (status = 404, description = "Pipeline, recipient, or invitation not found", body = ResponseError),
        (status = 409, description = "An add targets the pipeline owner or an existing invitation", body = ResponseError),
        (status = 413, description = "Request body too large", body = ResponseError),
        (status = 415, description = "Expected application/json", body = ResponseError),
        (status = 422, description = "Invalid invitation request", body = ResponseError),
        (status = 500, description = "Internal server error", body = ResponseError)
    ),
    tag = "pipelines",
    security(("bearerAuth" = []))
)]
pub async fn patch_pipeline_invitations(
    State(state): State<Arc<AppState>>,
    Extension(actor): Extension<Actor>,
    ApiPath(pipeline_id): ApiPath<Uuid>,
    ApiJson(payload): ApiJson<PatchPipelineInvitationsRequest>,
) -> Result<ResponseData<()>, ResponseError> {
    let user_ids = payload.user_ids()?;
    let mut actions = Vec::with_capacity(2);
    if !payload.add.is_empty() {
        actions.push(Action::PipelinesInvite);
    }
    if !payload.update.is_empty() || !payload.remove.is_empty() {
        actions.push(Action::PipelinesManageInvitations);
    }

    let mut client = state.db_pool.get().await.ctx("get database connection")?;
    let tx = client.transaction().await.ctx("start transaction")?;
    let recipients = lock_pipeline_recipients(&tx, &user_ids).await?;
    let (pipeline, _) = authorize_pipeline_actions(&tx, pipeline_id, &actor, &actions).await?;

    if !payload.add.is_empty() {
        for entry in &payload.add {
            if pipeline.owner_user_id == Some(entry.user_id) {
                return Err(invitation_error(
                    StatusCode::CONFLICT,
                    "Pipeline owner does not need an invitation",
                    "add",
                    entry.user_id,
                ));
            }
            if !recipients.contains(&entry.user_id) {
                return Err(invitation_error(
                    StatusCode::NOT_FOUND,
                    "Invitation recipient not found",
                    "add",
                    entry.user_id,
                ));
            }
        }
        let (ids, roles): (Vec<_>, Vec<_>) = payload
            .add
            .iter()
            .map(|entry| (entry.user_id, entry.role.as_str()))
            .unzip();
        let rows = tx.query(
            "INSERT INTO pipeline_user_roles (pipeline_id, user_id, role)
             SELECT $1, changes.user_id, changes.role FROM unnest($2::uuid[], $3::text[]) AS changes(user_id, role)
             ON CONFLICT (pipeline_id, user_id) DO NOTHING RETURNING user_id",
            &[&pipeline_id, &ids, &roles],
        ).await.ctx("add pipeline invitations")?;
        if let Some(id) = missing_result(&rows, &ids)? {
            return Err(invitation_error(
                StatusCode::CONFLICT,
                "Invitation already exists",
                "add",
                id,
            ));
        }
    }
    if !payload.update.is_empty() {
        let (ids, roles): (Vec<_>, Vec<_>) = payload
            .update
            .iter()
            .map(|entry| (entry.user_id, entry.role.as_str()))
            .unzip();
        let rows = tx.query(
            "UPDATE pipeline_user_roles AS invitation SET role = changes.role, last_updated = CURRENT_TIMESTAMP
             FROM unnest($2::uuid[], $3::text[]) AS changes(user_id, role)
             WHERE invitation.pipeline_id = $1 AND invitation.user_id = changes.user_id
             RETURNING invitation.user_id",
            &[&pipeline_id, &ids, &roles],
        ).await.ctx("update pipeline invitations")?;
        if let Some(id) = missing_result(&rows, &ids)? {
            return Err(invitation_error(
                StatusCode::NOT_FOUND,
                "Invitation not found",
                "update",
                id,
            ));
        }
    }
    if !payload.remove.is_empty() {
        let rows = tx.query(
            "DELETE FROM pipeline_user_roles WHERE pipeline_id = $1 AND user_id = ANY($2::uuid[]) RETURNING user_id",
            &[&pipeline_id, &payload.remove],
        ).await.ctx("remove pipeline invitations")?;
        if let Some(id) = missing_result(&rows, &payload.remove)? {
            return Err(invitation_error(
                StatusCode::NOT_FOUND,
                "Invitation not found",
                "remove",
                id,
            ));
        }
    }

    tx.commit().await.ctx("commit transaction")?;
    Ok(ResponseData::from_status(StatusCode::NO_CONTENT))
}
