// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use crate::response::ResponseError;
use axum::http::StatusCode;
use chrono::{DateTime, Utc};
use patrolli::config::lookup_table::{Bgp, Key, LookupTable, Source};
use patrolli::db::{models::serialize_utc_as_local, schema::AdmStatus};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;
use uuid::Uuid;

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
    pub(super) fn into_table(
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

pub(super) fn row_to_table(row: &tokio_postgres::Row) -> anyhow::Result<LookupTableResponse> {
    Ok(LookupTableResponse {
        lookup_table_id: row.try_get(0)?,
        name: row.try_get(1)?,
        adm_status: row.try_get::<_, i16>(2)?.try_into()?,
        labels: row.try_get(3)?,
        source: serde_json::from_value(row.try_get(4)?)?,
        key: serde_json::from_value(row.try_get(5)?)?,
        last_updated: row.try_get(6)?,
    })
}

pub(super) fn not_found(id: Uuid) -> ResponseError {
    ResponseError::from_status(StatusCode::NOT_FOUND)
        .with_title("Lookup table not found")
        .with_detail(format!("Lookup table with id {id} not found"))
}
