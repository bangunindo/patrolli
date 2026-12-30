// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use crate::error::ApiResultExt;
use crate::extract::{ApiJson, ApiPath};
use crate::response::{ResponseData, ResponseError};
use crate::state::AppState;
use axum::extract::State;
use axum::http::StatusCode;
use chrono::{DateTime, Utc};
use patrolli::config::sensitive::{Masked, SensitiveFields};
use patrolli::config::sink::{Config, Sink, SinkKind};
use patrolli::config::{Batch, Channel, Retry};
use patrolli::db::models::serialize_utc_as_local;
use patrolli::db::schema::{AdmStatus, SinkInputs, Sinks, default_adm_status};
use sea_query::{Expr, ExprTrait, LockType, PgFunc, PostgresQueryBuilder, Query as DbQuery};
use sea_query_postgres::PostgresBinder;
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use utoipa::ToSchema;
use uuid::Uuid;

#[derive(Debug, Clone, Deserialize, ToSchema)]
pub struct UpdateSinkRequest {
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

impl UpdateSinkRequest {
    /// Validates the request and normalizes its batch and retry to the values stored.
    pub fn validate(&mut self) -> anyhow::Result<()> {
        let mut sink = Sink {
            id: Uuid::now_v7(),
            name: self.name.clone(),
            worker_count: self.worker_count as usize,
            inputs: vec![],
            config: self.config.clone(),
            channel: self.channel,
            batch: self.batch,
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
pub struct UpdateSinkResponse {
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

/// Update a sink's configuration without changing its input connections.
#[utoipa::path(
    put,
    path = "/sinks/{sink_id}",
    params(
        ("sink_id" = Uuid, Path, description = "Sink UUID")
    ),
    request_body = UpdateSinkRequest,
    responses(
        (status = 200, description = "Sink updated; input connections preserved", body = ResponseData<UpdateSinkResponse>),
        (status = 400, description = "Invalid path parameters or JSON syntax", body = ResponseError),
        (status = 401, description = "Unauthenticated", body = ResponseError),
        (status = 403, description = "Account disabled or permission denied", body = ResponseError),
        (status = 413, description = "Request body too large", body = ResponseError),
        (status = 415, description = "Expected application/json", body = ResponseError),
        (status = 422, description = "Invalid request body", body = ResponseError),
        (status = 404, description = "Sink not found", body = ResponseError),
        (status = 500, description = "Internal server error", body = ResponseError)
    ),
    tag = "sinks",
    security(
        ("bearerAuth" = [])
    )
)]
pub async fn update_sink(
    State(state): State<Arc<AppState>>,
    ApiPath(sink_id): ApiPath<Uuid>,
    ApiJson(mut payload): ApiJson<UpdateSinkRequest>,
) -> Result<ResponseData<UpdateSinkResponse>, ResponseError> {
    payload.validate().bad_request("Validation error")?;

    let mut client = state.db_pool.get().await.ctx("get database connection")?;

    let tx = client.transaction().await.ctx("start transaction")?;

    let inputs: Expr = DbQuery::select()
        .expr(PgFunc::array_agg(Expr::col(SinkInputs::InputId)))
        .from(SinkInputs::Table)
        .and_where(Expr::col(SinkInputs::SinkId).eq(sink_id))
        .to_owned()
        .into();
    let mut query = DbQuery::select();
    query
        .columns([(Sinks::Table, Sinks::Type), (Sinks::Table, Sinks::Config)])
        .expr_as(inputs, "inputs")
        .from(Sinks::Table)
        .and_where(Expr::col((Sinks::Table, Sinks::SinkId)).eq(sink_id))
        .lock(LockType::Update);

    let (sql, values) = query.build_postgres(PostgresQueryBuilder);
    let row_opt = tx
        .query_opt(sql.as_str(), &values.as_params())
        .await
        .ctx("query sink")?;

    let Some(row) = row_opt else {
        return Err(ResponseError::from_status(StatusCode::NOT_FOUND)
            .with_title("Sink not found")
            .with_detail(format!("Sink with id {} not found", sink_id)));
    };

    let inputs = row
        .try_get::<_, Option<Vec<Uuid>>>("inputs")
        .ctx("get sink inputs")?
        .unwrap_or_default();

    // keep stored secrets
    let stored_type: String = row.try_get(0).ctx("get sink type")?;
    let stored_config: serde_json::Value = row.try_get(1).ctx("get sink config")?;
    payload
        .config
        .keep_stored(&stored_type, stored_config)
        .bad_request("Validation error")?;

    // encrypt secrets
    payload
        .config
        .encrypt_all(&state.secret_keys)
        .ctx("encrypt sink config")?;

    let now = Utc::now();
    let (sql, values) = DbQuery::update()
        .table(Sinks::Table)
        .and_where(Expr::col((Sinks::Table, Sinks::SinkId)).eq(sink_id))
        .value(Sinks::Name, payload.name.clone())
        .value(Sinks::Type, SinkKind::from(&payload.config).to_string())
        .value(Sinks::AdmStatus, payload.adm_status as i16)
        .value(Sinks::Labels, payload.labels.clone())
        .value(Sinks::WorkerCount, payload.worker_count)
        .value(
            Sinks::Config,
            payload
                .config
                .to_json_value()
                .ctx("serialize sink config")?,
        )
        .value(Sinks::BatchSize, payload.batch.batch_size as i32)
        .value(
            Sinks::BatchTimeoutMs,
            payload.batch.batch_timeout.as_millis() as i32,
        )
        .value(
            Sinks::Channel,
            serde_json::to_value(payload.channel).ctx("serialize channel config")?,
        )
        .value(
            Sinks::Retry,
            serde_json::to_value(payload.retry).ctx("serialize retry config")?,
        )
        .value(Sinks::LastUpdated, now)
        .build_postgres(PostgresQueryBuilder);

    let affected = tx
        .execute(sql.as_str(), &values.as_params())
        .await
        .ctx("execute sink update query")?;

    if affected == 0 {
        return Err(ResponseError::from_status(StatusCode::NOT_FOUND)
            .with_title("Sink not found")
            .with_detail(format!("No sink found for sink_id: {}", sink_id)));
    }

    tx.commit().await.ctx("commit transaction")?;

    Ok(
        ResponseData::from_status(StatusCode::OK).with_data(UpdateSinkResponse {
            sink_id,
            name: payload.name,
            adm_status: payload.adm_status,
            labels: payload.labels,
            worker_count: payload.worker_count,
            inputs,
            config: Masked(payload.config),
            channel: payload.channel,
            batch: payload.batch,
            retry: payload.retry,
            last_updated: now,
        }),
    )
}
