// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use crate::error::ApiResultExt;
use crate::handlers::roles::{NoParams, invalid, read_snapshot};
use crate::response::{ResponseData, ResponseError};
use crate::state::AppState;
use axum::http::StatusCode;
use axum::{
    Extension,
    extract::{Query, State, rejection::QueryRejection},
};
use patrolli::authz::{Action, Actor, ScopeKind};
use serde::Serialize;
use std::sync::Arc;
use utoipa::ToSchema;

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct ActionEntry {
    pub action: Action,
    pub scope_kinds: &'static [ScopeKind],
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct RoleCatalogResponse {
    pub actions: Vec<ActionEntry>,
    pub assignment_bound_kinds: Vec<ScopeKind>,
}

/// List supported actions and permission scopes
#[utoipa::path(
    get,
    path = "/roles/catalog",
    responses(
        (status = 200, description = "Supported actions and scopes, not caller capabilities", body = ResponseData<RoleCatalogResponse>),
        (status = 400, description = "Unexpected parameters", body = ResponseError),
        (status = 401, description = "Unauthorized", body = ResponseError),
        (status = 403, description = "Forbidden", body = ResponseError),
        (status = 500, description = "Internal server error", body = ResponseError)
    ),
    tag = "roles",
    security(
        ("bearerAuth" = [])
    )
)]
pub async fn role_catalog(
    State(state): State<Arc<AppState>>,
    Extension(actor): Extension<Actor>,
    query: Result<Query<NoParams>, QueryRejection>,
) -> Result<ResponseData<RoleCatalogResponse>, ResponseError> {
    query.map_err(|_| invalid("Unexpected query parameters"))?;

    let mut client = state.db_pool.get().await.ctx("get database connection")?;
    let (tx, _) = read_snapshot(&mut client, &actor, &[]).await?;

    tx.commit().await.ctx("finish role catalog")?;

    let mut actions: Vec<_> = Action::ALL
        .iter()
        .map(|&action| ActionEntry {
            action,
            scope_kinds: action.scope_kinds(),
        })
        .collect();
    actions.sort_by_key(|entry| entry.action.as_str());
    let assignment_bound_kinds = vec![
        ScopeKind::All,
        ScopeKind::BelowActor,
        ScopeKind::AtOrBelowActor,
    ];

    Ok(
        ResponseData::from_status(StatusCode::OK).with_data(RoleCatalogResponse {
            actions,
            assignment_bound_kinds,
        }),
    )
}
