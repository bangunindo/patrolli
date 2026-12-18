// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use crate::OrderByDirection;
use crate::error::ApiResultExt;
use crate::handlers::pipelines::{PIPELINE_COLUMNS, row_to_pipeline, viewable_pipelines};
use crate::response::{ResponseData, ResponseError};
use crate::state::AppState;
use axum::Extension;
use axum::extract::State;
use axum::http::StatusCode;
use axum_extra::extract::Query as ApiQuery;
use chrono::{DateTime, Utc};
use patrolli::authz::Actor;
use patrolli::db::models::serialize_utc_as_local;
use patrolli::db::query::generate_count_query;
use patrolli::db::schema::{
    AdmStatus, HostTemplates, Items, PipelineCanvases, PipelineNodeSinks, PipelineNodeSourceItems,
    PipelineNodes, Pipelines, Visibility,
};
use sea_query::extension::postgres::PgExpr;
use sea_query::{
    ColumnRef, Expr, ExprTrait, Func, IntoColumnRef, PostgresQueryBuilder, Query as DbQuery,
    QueryStatementBuilder,
};
use sea_query_postgres::PostgresBinder;
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use tokio_postgres::IsolationLevel;
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

#[derive(Clone, Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct ListPipelineRequest {
    pub name: Option<String>,
    #[serde(default = "default_list_limit")]
    pub limit: u64,
    #[serde(default)]
    pub offset: u64,
    #[serde(default)]
    pub order_by: PipelineOrderBy,
    #[serde(default)]
    pub order_dir: OrderByDirection,
}

fn default_list_limit() -> u64 {
    20
}

#[derive(Default, Clone, Debug, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum PipelineOrderBy {
    #[default]
    Name,
    CreatedAt,
    LastUpdated,
}

impl From<PipelineOrderBy> for ColumnRef {
    fn from(value: PipelineOrderBy) -> Self {
        match value {
            PipelineOrderBy::Name => Pipelines::Name,
            PipelineOrderBy::CreatedAt => Pipelines::CreatedAt,
            PipelineOrderBy::LastUpdated => Pipelines::LastUpdated,
        }
        .into_column_ref()
    }
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct ListPipelineResponseInner {
    pub pipeline_id: Uuid,
    pub name: String,
    /// Always `0` (private).
    #[deprecated(note = "Pipelines are private.")]
    #[schema(value_type = i16)]
    pub visibility: Visibility,
    pub sink_count: i64,
    pub host_count: i64,
    pub owner_user_id: Option<Uuid>,
    #[schema(value_type = i16)]
    pub adm_status: AdmStatus,
    #[serde(serialize_with = "serialize_utc_as_local")]
    pub created_at: DateTime<Utc>,
    #[serde(serialize_with = "serialize_utc_as_local")]
    pub last_updated: DateTime<Utc>,
}

#[allow(deprecated)]
fn row_to_list_pipeline(row: &tokio_postgres::Row) -> anyhow::Result<ListPipelineResponseInner> {
    let pipeline = row_to_pipeline(row)?;

    Ok(ListPipelineResponseInner {
        pipeline_id: pipeline.pipeline_id,
        name: pipeline.name,
        visibility: Visibility::Private,
        sink_count: row.try_get("sink_count")?,
        host_count: row.try_get("host_count")?,
        owner_user_id: pipeline.owner_user_id,
        adm_status: pipeline.adm_status,
        created_at: pipeline.created_at,
        last_updated: pipeline.last_updated,
    })
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct ListPipelineResponse {
    pub pipelines: Vec<ListPipelineResponseInner>,
    pub total: u32,
}

/// List pipelines
///
/// Returns only pipelines the caller can view. The total excludes inaccessible pipelines.
#[utoipa::path(
    get,
    path = "/pipelines",
    params(ListPipelineRequest),
    responses(
        (status = 200, description = "List of pipelines", body = ResponseData<ListPipelineResponse>),
        (status = 500, description = "Internal server error", body = ResponseError)
    ),
    tag = "pipelines",
    security(
        ("bearerAuth" = [])
    )
)]
pub async fn list_pipelines(
    State(state): State<Arc<AppState>>,
    Extension(actor): Extension<Actor>,
    ApiQuery(params): ApiQuery<ListPipelineRequest>,
) -> Result<ResponseData<ListPipelineResponse>, ResponseError> {
    let mut client = state.db_pool.get().await.ctx("get database connection")?;
    let tx = client
        .build_transaction()
        .isolation_level(IsolationLevel::RepeatableRead)
        .read_only(true)
        .start()
        .await
        .ctx("start transaction")?;

    let mut query = DbQuery::select();
    query
        .columns(PIPELINE_COLUMNS)
        .from(Pipelines::Table)
        .cond_where(viewable_pipelines(&actor));

    if let Some(name) = &params.name {
        query.and_where(Expr::col(Pipelines::Name).ilike(format!("%{}%", name)));
    }

    let total_query = generate_count_query(&query);

    // Count hosts and sinks used in the canvas.
    query.expr_as(
        Expr::SubQuery(
            None,
            Box::new(
                DbQuery::select()
                    .expr(Func::count_distinct(Expr::col((
                        HostTemplates::Table,
                        HostTemplates::HostId,
                    ))))
                    .from(PipelineCanvases::Table)
                    .inner_join(
                        PipelineNodes::Table,
                        Expr::col((PipelineNodes::Table, PipelineNodes::CanvasId))
                            .equals((PipelineCanvases::Table, PipelineCanvases::CanvasId)),
                    )
                    .inner_join(
                        PipelineNodeSourceItems::Table,
                        Expr::col((
                            PipelineNodeSourceItems::Table,
                            PipelineNodeSourceItems::NodeId,
                        ))
                        .equals((PipelineNodes::Table, PipelineNodes::NodeId)),
                    )
                    .inner_join(
                        Items::Table,
                        Expr::col((Items::Table, Items::ItemId)).equals((
                            PipelineNodeSourceItems::Table,
                            PipelineNodeSourceItems::ItemId,
                        )),
                    )
                    .inner_join(
                        HostTemplates::Table,
                        Expr::col((HostTemplates::Table, HostTemplates::HostTemplateId))
                            .equals((Items::Table, Items::HostTemplateId)),
                    )
                    .and_where(
                        Expr::col((PipelineCanvases::Table, PipelineCanvases::PipelineId))
                            .eq(Expr::col((Pipelines::Table, Pipelines::PipelineId))),
                    )
                    .to_owned()
                    .into_sub_query_statement(),
            ),
        ),
        "host_count",
    );

    query.expr_as(
        Expr::SubQuery(
            None,
            Box::new(
                DbQuery::select()
                    .expr(Func::count_distinct(Expr::col((
                        PipelineNodeSinks::Table,
                        PipelineNodeSinks::SinkId,
                    ))))
                    .from(PipelineCanvases::Table)
                    .inner_join(
                        PipelineNodes::Table,
                        Expr::col((PipelineNodes::Table, PipelineNodes::CanvasId))
                            .equals((PipelineCanvases::Table, PipelineCanvases::CanvasId)),
                    )
                    .inner_join(
                        PipelineNodeSinks::Table,
                        Expr::col((PipelineNodeSinks::Table, PipelineNodeSinks::NodeId))
                            .equals((PipelineNodes::Table, PipelineNodes::NodeId)),
                    )
                    .and_where(
                        Expr::col((PipelineCanvases::Table, PipelineCanvases::PipelineId))
                            .eq(Expr::col((Pipelines::Table, Pipelines::PipelineId))),
                    )
                    .to_owned()
                    .into_sub_query_statement(),
            ),
        ),
        "sink_count",
    );

    query.order_by(params.order_by, params.order_dir.into());
    query.limit(params.limit).offset(params.offset);

    let (sql, values) = query.build_postgres(PostgresQueryBuilder);
    let rows = tx
        .query(sql.as_str(), &values.as_params())
        .await
        .ctx("execute query")?;

    let pipelines = rows
        .iter()
        .map(row_to_list_pipeline)
        .collect::<anyhow::Result<Vec<ListPipelineResponseInner>>>()
        .ctx("parse pipeline")?;

    // count all matches, ignoring limit and offset
    let (sql, values) = total_query.build_postgres(PostgresQueryBuilder);
    let total: i64 = tx
        .query_one(sql.as_str(), &values.as_params())
        .await
        .ctx("execute total count query")?
        .try_get(0)
        .ctx("parse total count")?;
    tx.commit().await.ctx("commit transaction")?;

    Ok(
        ResponseData::from_status(StatusCode::OK).with_data(ListPipelineResponse {
            pipelines,
            total: total as u32,
        }),
    )
}
