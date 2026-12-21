// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

pub(super) mod create_pipeline_invitation;
pub(super) mod delete_pipeline_invitation;
pub(super) mod list_pipeline_invitations;
pub(super) mod update_pipeline_invitation;

pub use create_pipeline_invitation::create_pipeline_invitation;
pub use delete_pipeline_invitation::delete_pipeline_invitation;
pub use list_pipeline_invitations::list_pipeline_invitations;
pub use update_pipeline_invitation::update_pipeline_invitation;

use crate::response::ResponseError;
use axum::http::StatusCode;
use patrolli::authz::PipelineRole;
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;
use uuid::Uuid;

#[derive(Debug, Deserialize, Serialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct PipelineInvitation {
    pub user_id: Uuid,
    pub role: PipelineRole,
}

fn invitation_not_found() -> ResponseError {
    ResponseError::from_status(StatusCode::NOT_FOUND).with_title("Invitation not found")
}
