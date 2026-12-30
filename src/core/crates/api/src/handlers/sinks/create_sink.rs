// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use crate::error::ApiResultExt;
use crate::extract::ApiJson;
use crate::response::{ResponseData, ResponseError};
use crate::state::AppState;
use axum::extract::State;
use axum::http::StatusCode;
use chrono::{DateTime, Utc};
use patrolli::config::sensitive::{Masked, SensitiveFields};
use patrolli::config::sink::{Config, Sink, SinkKind};
use patrolli::config::{Batch, Channel, Retry};
use patrolli::db::models::serialize_utc_as_local;
use patrolli::db::schema::{AdmStatus, Sinks, default_adm_status};
use sea_query::{PostgresQueryBuilder, Query as DbQuery};
use sea_query_postgres::PostgresBinder;
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use utoipa::ToSchema;
use uuid::Uuid;

#[derive(Debug, Clone, Deserialize, ToSchema)]
pub struct CreateSinkRequest {
    pub name: String,
    #[schema(default = default_adm_status, value_type = i16)]
    pub adm_status: AdmStatus,
    pub labels: serde_json::Value,
    #[serde(default)]
    pub worker_count: u32,
    pub config: Config,
    pub batch: Batch,
    pub channel: Channel,
    /// Omitted takes every default.
    #[serde(default)]
    pub retry: Retry,
}

impl CreateSinkRequest {
    /// Validates the request and normalizes its batch and retry to the values stored.
    pub fn validate(&mut self) -> anyhow::Result<()> {
        let mut sink = Sink {
            id: Uuid::now_v7(),
            name: self.name.clone(),
            worker_count: self.worker_count as usize,
            inputs: vec![],
            config: self.config.clone(),
            batch: self.batch,
            channel: self.channel,
            retry: self.retry,
        };
        sink.validate()?;
        self.batch = sink.batch;
        self.retry = sink.retry;

        if self.worker_count == 0 {
            anyhow::bail!("Worker count must be greater than 0");
        }

        if self.name.trim().is_empty() {
            anyhow::bail!("Sink name cannot be empty");
        }

        Ok(())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct CreateSinkResponse {
    pub sink_id: Uuid,
    pub name: String,
    #[schema(value_type = i16)]
    pub adm_status: AdmStatus,
    pub labels: serde_json::Value,
    pub worker_count: u32,
    pub inputs: Vec<Uuid>,
    #[schema(value_type = Config)]
    pub config: Masked<Config>,
    pub channel: Channel,
    pub batch: Batch,
    pub retry: Retry,
    #[serde(serialize_with = "serialize_utc_as_local")]
    pub last_updated: DateTime<Utc>,
}

/// Create a sink. Pipeline APIs manage its input connections.
#[utoipa::path(
    post,
    path = "/sinks",
    request_body(
        content = CreateSinkRequest,
        description = "Sink configuration only. Legacy routing fields are accepted but ignored; pipeline APIs manage input connections.",
        content_type = "application/json",
    ),
    responses(
        (status = 201, description = "Sink created", body = ResponseData<CreateSinkResponse>),
        (status = 400, description = "Validation error", body = ResponseError),
        (status = 401, description = "Unauthenticated", body = ResponseError),
        (status = 403, description = "Account disabled or permission denied", body = ResponseError),
        (status = 413, description = "Request body too large", body = ResponseError),
        (status = 415, description = "Expected application/json", body = ResponseError),
        (status = 422, description = "Invalid request body", body = ResponseError),
        (status = 500, description = "Internal server error", body = ResponseError)
    ),
    tag = "sinks",
    security(
        ("bearerAuth" = [])
    )
)]
pub async fn create_sink(
    State(state): State<Arc<AppState>>,
    ApiJson(mut payload): ApiJson<CreateSinkRequest>,
) -> Result<ResponseData<CreateSinkResponse>, ResponseError> {
    // check secrets
    payload.config.check_new().bad_request("Validation error")?;

    payload.validate().bad_request("Validation error")?;

    // encrypt secrets
    payload
        .config
        .encrypt_all(&state.secret_keys)
        .ctx("encrypt sink config")?;

    let mut client = state.db_pool.get().await.ctx("get database connection")?;

    let tx = client.transaction().await.ctx("start transaction")?;

    let sink_id = Uuid::now_v7();
    let now = Utc::now();
    let (sql, values) = DbQuery::insert()
        .into_table(Sinks::Table)
        .columns([
            Sinks::SinkId,
            Sinks::Name,
            Sinks::Type,
            Sinks::AdmStatus,
            Sinks::Labels,
            Sinks::LastUpdated,
            Sinks::WorkerCount,
            Sinks::Config,
            Sinks::BatchSize,
            Sinks::BatchTimeoutMs,
            Sinks::Channel,
            Sinks::Retry,
        ])
        .values([
            sink_id.into(),
            payload.name.clone().into(),
            SinkKind::from(&payload.config).to_string().into(),
            (payload.adm_status as i16).into(),
            payload.labels.clone().into(),
            now.into(),
            payload.worker_count.into(),
            payload
                .config
                .to_json_value()
                .ctx("serialize sink config")?
                .into(),
            (payload.batch.batch_size as i32).into(),
            (payload.batch.batch_timeout.as_millis() as i32).into(),
            serde_json::to_value(payload.channel)
                .ctx("serialize channel config")?
                .into(),
            serde_json::to_value(payload.retry)
                .ctx("serialize retry config")?
                .into(),
        ])
        .ctx("build insert query")?
        .build_postgres(PostgresQueryBuilder);

    _ = tx
        .execute(sql.as_str(), &values.as_params())
        .await
        .ctx("execute insert query")?;

    tx.commit().await.ctx("commit transaction")?;

    Ok(
        ResponseData::from_status(StatusCode::CREATED).with_data(CreateSinkResponse {
            sink_id,
            name: payload.name,
            adm_status: payload.adm_status,
            labels: payload.labels,
            worker_count: payload.worker_count,
            inputs: vec![],
            config: Masked(payload.config),
            channel: payload.channel,
            batch: payload.batch,
            retry: payload.retry,
            last_updated: now,
        }),
    )
}
