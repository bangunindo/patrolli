// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use sea_query::extension::postgres::PgBinOper;
use sea_query::{Expr, ExprTrait};
use serde::{Deserialize, Deserializer};
use serde_json::{Map, Value};

pub(super) fn search_pattern(search: &str) -> String {
    let literal = search
        .trim()
        .replace('\\', "\\\\")
        .replace('%', "\\%")
        .replace('_', "\\_");
    format!("%{literal}%")
}

#[derive(Clone, Debug)]
pub struct LabelFilter(Map<String, Value>);

impl<'de> Deserialize<'de> for LabelFilter {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let text = String::deserialize(deserializer)?;
        serde_json::from_str::<Map<String, Value>>(&text)
            .map(Self)
            .map_err(serde::de::Error::custom)
    }
}

impl LabelFilter {
    pub fn contains(&self, column: Expr) -> Option<Expr> {
        (!self.0.is_empty())
            .then(|| column.binary(PgBinOper::Contains, Value::Object(self.0.clone())))
    }
}
