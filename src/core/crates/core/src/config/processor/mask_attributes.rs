// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use super::AttributeTable;
use super::attribute_collect::RegexPattern;
use anyhow::{Result, bail};
use serde::{Deserialize, Serialize};
use utoipa::openapi::schema::{AnyOfBuilder, ObjectBuilder, Type};
use utoipa::{PartialSchema, ToSchema};

/// Mask one exact attribute key. Chain processors to mask additional keys.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct MaskAttributes {
    pub table: AttributeTable,
    pub attribute_key: String,
    pub operation: MaskOperation,
    #[serde(default)]
    pub preserve_length: bool,
    /// Maximum matched Unicode characters to mask when preserve_length is enabled.
    /// Omit to mask the entire match; any remaining characters are kept.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schema(minimum = 1)]
    pub length: Option<usize>,
    /// A literal, typed replacement; strings are never interpreted as templates.
    pub mask_with: MaskValue,
    /// Partial masking replaces all capture groups, or the whole match when
    /// there are no groups. Full masking does not use a regular expression.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schema(value_type = Option<String>)]
    pub value_regex: Option<RegexPattern>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum MaskOperation {
    Partial,
    Full,
}

/// JSON scalar replacements supported by the attribute writer.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(untagged, try_from = "serde_json::Value")]
pub enum MaskValue {
    String(String),
    Integer(i64),
    Double(f64),
    Null,
}

impl TryFrom<serde_json::Value> for MaskValue {
    type Error = &'static str;

    fn try_from(value: serde_json::Value) -> std::result::Result<Self, Self::Error> {
        match value {
            serde_json::Value::Null => Ok(Self::Null),
            serde_json::Value::String(value) => Ok(Self::String(value)),
            serde_json::Value::Number(value) => {
                // Read JSON numbers before converting so decimal/exponent spelling is accepted.
                if let Some(value) = value.as_i64() {
                    Ok(Self::Integer(value))
                } else {
                    value
                        .as_f64()
                        .filter(|v| v.is_finite())
                        .map(Self::Double)
                        .ok_or("mask_with must be a finite number")
                }
            }
            _ => Err("mask_with must be a string, number, or null"),
        }
    }
}

impl ToSchema for MaskValue {}

impl PartialSchema for MaskValue {
    fn schema() -> utoipa::openapi::RefOr<utoipa::openapi::schema::Schema> {
        // A unit variant's derived schema adds a default, accepting missing input.
        AnyOfBuilder::new()
            .item(String::schema())
            .item(i64::schema())
            .item(f64::schema())
            .item(ObjectBuilder::new().schema_type(Type::Null))
            .into()
    }
}

impl MaskAttributes {
    pub fn validate(&self) -> Result<()> {
        if self.attribute_key.trim().is_empty() {
            bail!("attribute_key must not be empty");
        }
        if self.operation == MaskOperation::Partial {
            if self.value_regex.is_none() {
                bail!("value_regex is required for partial masking");
            }
            if !matches!(self.mask_with, MaskValue::String(_)) {
                bail!("mask_with must be a string for partial masking");
            }
        } else if self.value_regex.is_some() {
            bail!("value_regex is only supported for partial masking");
        }
        if self.preserve_length
            && !matches!(&self.mask_with, MaskValue::String(s) if s.chars().count() == 1)
        {
            bail!("mask_with must contain exactly one character when preserve_length is enabled");
        }
        if self.length == Some(0) {
            bail!("length must be greater than zero");
        }
        if matches!(self.mask_with, MaskValue::Double(v) if !v.is_finite()) {
            bail!("mask_with must be a finite number");
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::processor::Config;
    use serde_json::{Value, json};

    fn config(extra: Value) -> Result<Config> {
        let mut fields = json!({
            "table": "record", "attribute_key": "email", "operation": "full",
            "mask_with": "*"
        });
        fields
            .as_object_mut()
            .unwrap()
            .extend(extra.as_object().unwrap().clone());
        let mut config: Config = serde_json::from_value(json!({
            "type": "mask_attributes", "config": fields
        }))?;
        config.validate()?;
        Ok(config)
    }

    #[test]
    fn typed_replacements_round_trip_without_conversion() {
        for value in [json!(null), json!(""), json!("null"), json!(2), json!(2.5)] {
            let config = config(json!({"mask_with": value})).unwrap();
            assert_eq!(config.to_json_value().unwrap()["mask_with"], value);
        }
        let missing = json!({"table": "record", "attribute_key": "x", "operation": "full"});
        assert!(serde_json::from_value::<MaskAttributes>(missing).is_err());
    }

    #[test]
    fn replacement_schema_keeps_null_explicit_without_a_default() {
        let schema = serde_json::to_value(MaskValue::schema()).unwrap();
        assert_eq!(schema["anyOf"][3], json!({"type": "null"}));
        let config = serde_json::to_value(MaskAttributes::schema()).unwrap();
        assert!(
            config["required"]
                .as_array()
                .unwrap()
                .contains(&json!("mask_with"))
        );
        assert_eq!(
            config["properties"]["length"]["minimum"].as_f64(),
            Some(1.0)
        );
        assert!(
            !config["required"]
                .as_array()
                .unwrap()
                .contains(&json!("length"))
        );
    }

    #[test]
    fn numeric_literals_accept_decimal_and_exponent_notation() {
        for literal in ["2", "2.50", "2.5e-3", "-1.25", "9223372036854775807"] {
            let json = format!(
                r#"{{"table":"record","attribute_key":"x","operation":"full","mask_with":{literal}}}"#
            );
            let config: MaskAttributes = serde_json::from_str(&json).unwrap();
            config.validate().unwrap();
            let mut processor: Config =
                serde_json::from_str(&format!(r#"{{"type":"mask_attributes","config":{json}}}"#))
                    .unwrap();
            processor.validate().unwrap();
        }
    }

    #[test]
    fn yaml_preserves_null_and_empty_replacement_values() {
        for literal in ["null", "''", "2", "'[REDACTED]'"] {
            let yaml = format!(
                "type: mask_attributes\nconfig:\n  table: record\n  attribute_key: email\n  operation: full\n  mask_with: {literal}\n"
            );
            let mut config: Config = serde_yaml_ng::from_str(&yaml).unwrap();
            config.validate().unwrap();
            let saved = serde_yaml_ng::to_string(&config).unwrap();
            let mut restored: Config = serde_yaml_ng::from_str(&saved).unwrap();
            restored.validate().unwrap();
            assert_eq!(
                config.to_json_value().unwrap(),
                restored.to_json_value().unwrap()
            );
        }
    }

    #[test]
    fn invalid_configs_are_rejected_before_execution() {
        for (extra, message) in [
            (json!({"attribute_key": " "}), "attribute_key"),
            (json!({"operation": "partial"}), "value_regex"),
            (json!({"operation": "partial", "value_regex": "("}), "regex"),
            (json!({"value_regex": "x"}), "partial"),
            (
                json!({"operation": "partial", "value_regex": "x", "mask_with": null}),
                "string",
            ),
            (
                json!({"preserve_length": true, "mask_with": "xx"}),
                "one character",
            ),
            (
                json!({"preserve_length": true, "mask_with": ""}),
                "one character",
            ),
            (
                json!({"preserve_length": true, "mask_with": null}),
                "one character",
            ),
            (json!({"mask_with": {"x": 1}}), "string, number, or null"),
            (json!({"mask_with": true}), "string, number, or null"),
            (json!({"preserve_length": true, "length": 0}), "length"),
            (json!({"preserve_length": true, "length": -1}), "usize"),
        ] {
            let error = config(extra).unwrap_err().to_string();
            assert!(error.contains(message), "{error}");
        }
        config(json!({"preserve_length": true, "mask_with": "🔒"})).unwrap();
        let bounded = config(json!({"preserve_length": true, "length": 2})).unwrap();
        assert_eq!(bounded.to_json_value().unwrap()["length"], 2);
    }
}
