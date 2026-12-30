// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use crate::error::ApiResultExt;
use crate::extract::{ApiJson, ApiPath};
use crate::response::{ResponseData, ResponseError};
use crate::state::AppState;
use axum::{extract::State, http::StatusCode};
use chrono::{DateTime, Utc};
use patrolli::config::processor::{Config, Processor, ProcessorKind};
use patrolli::db::models::serialize_utc_as_local;
use patrolli::db::schema::{
    AdmStatus, ItemProcessors, ProcessorInputs, Processors, default_adm_status,
};
use sea_query::extension::postgres::PgFunc;
use sea_query::{Expr, ExprTrait, PostgresQueryBuilder, Query as DbQuery};
use sea_query_postgres::PostgresBinder;
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use utoipa::ToSchema;
use uuid::Uuid;

#[derive(Debug, Clone, Deserialize, ToSchema)]
pub struct UpdateProcessorRequest {
    pub name: String,
    #[schema(default = default_adm_status, value_type = i16)]
    pub adm_status: AdmStatus,
    pub config: Config,
}

impl UpdateProcessorRequest {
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
pub struct UpdateProcessorResponse {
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

/// Update a processor's configuration without changing its input connections.
#[utoipa::path(
    put,
    path = "/processors/{processor_id}",
    params(("processor_id" = Uuid, Path, description = "Processor UUID")),
    request_body = UpdateProcessorRequest,
    responses(
        (status = 200, description = "Processor updated; input connections preserved", body = ResponseData<UpdateProcessorResponse>),
        (status = 400, description = "Invalid path parameters or JSON syntax", body = ResponseError),
        (status = 401, description = "Unauthenticated", body = ResponseError),
        (status = 403, description = "Account disabled or permission denied", body = ResponseError),
        (status = 404, description = "Processor not found", body = ResponseError),
        (status = 413, description = "Request body too large", body = ResponseError),
        (status = 415, description = "Expected application/json", body = ResponseError),
        (status = 422, description = "Invalid request body", body = ResponseError),
        (status = 500, description = "Internal server error", body = ResponseError)
    ),
    tag = "processors",
    security(("bearerAuth" = []))
)]
pub async fn update_processor(
    State(state): State<Arc<AppState>>,
    ApiPath(processor_id): ApiPath<Uuid>,
    ApiJson(payload): ApiJson<UpdateProcessorRequest>,
) -> Result<ResponseData<UpdateProcessorResponse>, ResponseError> {
    payload.validate().bad_request("Validation error")?;

    let mut client = state.db_pool.get().await.ctx("get database connection")?;
    let tx = client.transaction().await.ctx("start transaction")?;
    let input_processors: Expr = DbQuery::select()
        .expr(PgFunc::array_agg(Expr::col(ProcessorInputs::InputId)))
        .from(ProcessorInputs::Table)
        .and_where(Expr::col(ProcessorInputs::ProcessorId).eq(processor_id))
        .to_owned()
        .into();
    let input_items: Expr = DbQuery::select()
        .expr(PgFunc::array_agg(Expr::col(ItemProcessors::ItemId)))
        .from(ItemProcessors::Table)
        .and_where(Expr::col(ItemProcessors::ProcessorId).eq(processor_id))
        .to_owned()
        .into();
    let (sql, values) = DbQuery::select()
        .column(Processors::ProcessorId)
        .expr_as(input_processors, "input_processors")
        .expr_as(input_items, "input_items")
        .from(Processors::Table)
        .and_where(Expr::col(Processors::ProcessorId).eq(processor_id))
        .build_postgres(PostgresQueryBuilder);
    let row = tx
        .query_opt(sql.as_str(), &values.as_params())
        .await
        .ctx("query processor")?
        .ok_or_else(|| {
            ResponseError::from_status(StatusCode::NOT_FOUND)
                .with_title("Processor not found")
                .with_detail(format!("Processor with id {} not found", processor_id))
        })?;
    let input_processors = row
        .try_get::<_, Option<Vec<Uuid>>>("input_processors")
        .ctx("get processor inputs")?
        .unwrap_or_default();
    let input_items = row
        .try_get::<_, Option<Vec<Uuid>>>("input_items")
        .ctx("get item inputs")?
        .unwrap_or_default();

    let now = Utc::now();
    let (sql, values) = DbQuery::update()
        .table(Processors::Table)
        .and_where(Expr::col(Processors::ProcessorId).eq(processor_id))
        .value(Processors::Name, payload.name.clone())
        .value(
            Processors::Type,
            ProcessorKind::from(&payload.config).to_string(),
        )
        .value(Processors::AdmStatus, payload.adm_status as i16)
        .value(
            Processors::Config,
            payload.config.to_json_value().ctx("serialize config")?,
        )
        .value(Processors::LastUpdated, now)
        .build_postgres(PostgresQueryBuilder);
    let affected = tx
        .execute(sql.as_str(), &values.as_params())
        .await
        .ctx("execute processor update query")?;
    if affected == 0 {
        return Err(ResponseError::from_status(StatusCode::NOT_FOUND)
            .with_title("Processor not found")
            .with_detail(format!(
                "No processor found for processor_id: {}",
                processor_id
            )));
    }
    tx.commit().await.ctx("commit transaction")?;

    Ok(
        ResponseData::from_status(StatusCode::OK).with_data(UpdateProcessorResponse {
            processor_id,
            name: payload.name,
            adm_status: payload.adm_status,
            input_processors,
            input_items,
            config: payload.config,
            last_updated: now,
        }),
    )
}
