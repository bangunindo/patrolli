// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

pub mod create_lookup_table;
pub mod delete_lookup_table;
pub mod get_lookup_table;
pub mod list_lookup_tables;
pub mod update_lookup_table;

pub use create_lookup_table::create_lookup_table;
pub use delete_lookup_table::delete_lookup_table;
pub use get_lookup_table::get_lookup_table;
pub use list_lookup_tables::list_lookup_tables;
pub use update_lookup_table::update_lookup_table;

use crate::{error::ApiResultExt, response::ResponseError};
use axum::http::StatusCode;
use chrono::{DateTime, Utc};
use patrolli::config::lookup_table::{Bgp, Key, LookupTable, Source};
use patrolli::db::{models::serialize_utc_as_local, schema::AdmStatus};
use serde::{Deserialize, Serialize};
use utoipa::{OpenApi, ToSchema};
use uuid::Uuid;

async fn validate_bgp(
    tx: &deadpool_postgres::Transaction<'_>,
    table: &LookupTable,
) -> Result<(), ResponseError> {
    let Source::Bgp(bgp) = &table.source else {
        return Ok(());
    };
    let listener = tx
        .query_opt(
            "SELECT type FROM listeners WHERE listener_id = $1 FOR UPDATE",
            &[&bgp.listener],
        )
        .await
        .ctx("query BGP listener")?;
    if listener
        .as_ref()
        .map(|row| row.get::<_, String>(0))
        .as_deref()
        != Some("bgp")
    {
        return Err(ResponseError::from_status(StatusCode::BAD_REQUEST)
            .with_title("Validation error")
            .with_detail("source.listener must name a BGP listener"));
    }
    let claimed = tx.query_opt(
        "SELECT lookup_table_id FROM lookup_tables WHERE type = 'bgp' AND source->>'listener' = $1 AND lookup_table_id <> $2",
        &[&bgp.listener.to_string(), &table.id],
    ).await.ctx("check BGP listener assignment")?;
    if claimed.is_some() {
        return Err(ResponseError::from_status(StatusCode::CONFLICT)
            .with_title("Listener already assigned")
            .with_detail("A BGP listener can only feed one lookup table"));
    }
    Ok(())
}

#[derive(Debug, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct LookupTableRequest {
    pub name: String,
    #[schema(value_type = i16)]
    pub adm_status: AdmStatus,
    #[serde(default)]
    pub labels: Option<serde_json::Value>,
    pub source: Source,
    /// Required for file and processor sources. BGP uses its fixed key when omitted.
    pub key: Option<Key>,
}

impl LookupTableRequest {
    fn into_table(
        self,
        id: Uuid,
    ) -> anyhow::Result<(LookupTable, AdmStatus, Option<serde_json::Value>)> {
        let key = match (self.key, &self.source) {
            (Some(key), _) => key,
            (None, Source::Bgp(_)) => Bgp::key(),
            (None, _) => anyhow::bail!("key is required"),
        };
        let mut table = LookupTable {
            id,
            name: self.name,
            source: self.source,
            key,
        };
        table.validate_structure()?;
        Ok((table, self.adm_status, self.labels))
    }
}

#[derive(Debug, Serialize, ToSchema)]
pub struct LookupTableResponse {
    pub lookup_table_id: Uuid,
    pub name: String,
    #[schema(value_type = i16)]
    pub adm_status: AdmStatus,
    pub labels: Option<serde_json::Value>,
    pub source: Source,
    pub key: Key,
    #[serde(serialize_with = "serialize_utc_as_local")]
    pub last_updated: DateTime<Utc>,
}

fn row_to_table(row: &tokio_postgres::Row) -> anyhow::Result<LookupTableResponse> {
    Ok(LookupTableResponse {
        lookup_table_id: row.try_get("lookup_table_id")?,
        name: row.try_get("name")?,
        adm_status: row.try_get::<_, i16>("adm_status")?.try_into()?,
        labels: row.try_get("labels")?,
        source: serde_json::from_value(row.try_get("source_embed")?)?,
        key: serde_json::from_value(row.try_get("key_embed")?)?,
        last_updated: row.try_get("last_updated")?,
    })
}

const COLUMNS: &str = "lookup_table_id, name, adm_status, labels, last_updated, \
    jsonb_build_object('type', type) || source AS source_embed, \
    jsonb_build_object('type', key_type) || key AS key_embed";

fn not_found(id: Uuid) -> ResponseError {
    ResponseError::from_status(StatusCode::NOT_FOUND)
        .with_title("Lookup table not found")
        .with_detail(format!("Lookup table with id {id} not found"))
}

#[derive(OpenApi)]
#[openapi(paths(
    list_lookup_tables::list_lookup_tables,
    get_lookup_table::get_lookup_table,
    create_lookup_table::create_lookup_table,
    update_lookup_table::update_lookup_table,
    delete_lookup_table::delete_lookup_table
))]
pub struct LookupTablesHandler;
