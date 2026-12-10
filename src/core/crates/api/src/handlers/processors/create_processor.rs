// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use crate::authorization::require;
use crate::error::ApiResultExt;
use crate::response::{ResponseData, ResponseError};
use crate::state::AppState;
use axum::{Extension, Json, extract::State, http::StatusCode};
use chrono::{DateTime, Utc};
use patrolli::authz::{Action, Actor, Resource};
use patrolli::config::processor::{Config, Processor, ProcessorKind};
use patrolli::db::models::serialize_utc_as_local;
use patrolli::db::schema::{AdmStatus, Processors, default_adm_status};
use sea_query::{PostgresQueryBuilder, Query as DbQuery};
use sea_query_postgres::PostgresBinder;
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use utoipa::ToSchema;
use uuid::Uuid;

#[derive(Debug, Clone, Deserialize, ToSchema)]
pub struct CreateProcessorRequest {
    pub name: String,
    #[schema(default = default_adm_status, value_type = i16)]
    pub adm_status: AdmStatus,
    pub config: Config,
}

impl CreateProcessorRequest {
    pub fn validate(&self) -> anyhow::Result<()> {
        let mut processor = Processor {
            id: Uuid::now_v7(),
            name: self.name.clone(),
            config: self.config.clone(),
            inputs: vec![],
        };
        processor.validate()?;

        if self.name.trim().is_empty() {
            anyhow::bail!("Processor name cannot be empty");
        }

        Ok(())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct CreateProcessorResponse {
    pub processor_id: Uuid,
    pub name: String,
    #[schema(value_type = i16)]
    pub adm_status: AdmStatus,
    pub input_processors: Vec<Uuid>,
    pub input_items: Vec<Uuid>,
    pub config: Config,
    #[serde(serialize_with = "serialize_utc_as_local")]
    pub last_updated: DateTime<Utc>,
}

/// Create a processor. Pipeline APIs manage its input connections.
#[utoipa::path(
    post,
    path = "/processors",
    request_body(
        content = CreateProcessorRequest,
        description = "Processor configuration only. Legacy routing fields are accepted but ignored; pipeline APIs manage input connections.",
        content_type = "application/json",
    ),
    responses(
        (status = 201, description = "Processor created", body = ResponseData<CreateProcessorResponse>),
        (status = 400, description = "Validation error", body = ResponseError),
        (status = 401, description = "Unauthenticated", body = ResponseError),
        (status = 403, description = "Account disabled or permission denied", body = ResponseError),
        (status = 422, description = "Invalid request body"),
        (status = 500, description = "Internal server error", body = ResponseError)
    ),
    tag = "processors",
    security(("bearerAuth" = []))
)]
pub async fn create_processor(
    State(state): State<Arc<AppState>>,
    Extension(actor): Extension<Actor>,
    Json(payload): Json<CreateProcessorRequest>,
) -> Result<ResponseData<CreateProcessorResponse>, ResponseError> {
    require(&actor, Action::ConfigCreate, Resource::Global)?;
    payload.validate().bad_request("Validation error")?;

    let mut client = state.db_pool.get().await.ctx("get database connection")?;
    let tx = client.transaction().await.ctx("start transaction")?;
    let processor_id = Uuid::now_v7();
    let now = Utc::now();
    let (sql, values) = DbQuery::insert()
        .into_table(Processors::Table)
        .columns([
            Processors::ProcessorId,
            Processors::Name,
            Processors::Type,
            Processors::AdmStatus,
            Processors::LastUpdated,
            Processors::Config,
        ])
        .values([
            processor_id.into(),
            payload.name.clone().into(),
            ProcessorKind::from(&payload.config).to_string().into(),
            (payload.adm_status as i16).into(),
            now.into(),
            payload
                .config
                .to_json_value()
                .ctx("serialize config")?
                .into(),
        ])
        .ctx("build insert query")?
        .build_postgres(PostgresQueryBuilder);
    tx.execute(sql.as_str(), &values.as_params())
        .await
        .ctx("execute insert query")?;
    tx.commit().await.ctx("commit transaction")?;

    Ok(
        ResponseData::from_status(StatusCode::CREATED).with_data(CreateProcessorResponse {
            processor_id,
            name: payload.name,
            adm_status: payload.adm_status,
            input_processors: vec![],
            input_items: vec![],
            config: payload.config,
            last_updated: now,
        }),
    )
}
