// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use super::AttributeTable;
use super::attribute_collect::RegexPattern;
use anyhow::{Context, Result, bail};
use rustc_hash::FxHashSet;
use serde::{Deserialize, Serialize};
use utoipa::openapi::schema::{AnyOfBuilder, ObjectBuilder, Type};
use utoipa::{PartialSchema, ToSchema};

/// Mask multiple attributes, rebuilding each affected attribute table once.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct MaskAttributes {
    /// Independent masking rules; must not be empty. Each table/key pair may
    /// occur only once, and every rule reads the incoming values.
    #[schema(min_items = 1)]
    pub masks: Vec<MaskRule>,
}

/// Mask one exact attribute key with its own replacement and length settings.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct MaskRule {
    pub table: AttributeTable,
    pub attribute_key: String,
    #[serde(flatten)]
    pub operation: MaskOperation,
    #[serde(default)]
    pub preserve_length: bool,
    /// Maximum matched Unicode characters to mask when preserve_length is enabled.
    /// Omit to mask the entire match; any remaining characters are kept.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schema(minimum = 1)]
    pub length: Option<usize>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema)]
#[serde(tag = "operation", rename_all = "snake_case", deny_unknown_fields)]
pub enum MaskOperation {
    Full {
        /// A literal, typed replacement; strings are never interpreted as templates.
        mask_with: MaskValue,
    },
    Partial {
        /// Replace all capture groups, or the whole match when there are no groups.
        #[schema(value_type = String)]
        value_regex: RegexPattern,
        /// A literal string replacement; capture groups are not expanded.
        mask_with: String,
    },
}

/// JSON scalar replacements supported by the attribute writer.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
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
        if self.masks.is_empty() {
            bail!("masks must not be empty");
        }
        let mut destinations = FxHashSet::default();
        for (i, rule) in self.masks.iter().enumerate() {
            rule.validate().with_context(|| format!("masks[{i}]"))?;
            if !destinations.insert((&rule.table, &rule.attribute_key)) {
                bail!(
                    "masks[{i}].attribute_key {:?} is written twice in {}",
                    rule.attribute_key,
                    rule.table.as_str()
                );
            }
        }
        Ok(())
    }
}

impl MaskRule {
    pub fn validate(&self) -> Result<()> {
        if self.attribute_key.trim().is_empty() {
            bail!("attribute_key must not be empty");
        }
        let replacement = match &self.operation {
            MaskOperation::Full { mask_with } => match mask_with {
                MaskValue::String(value) => Some(value),
                MaskValue::Double(value) if !value.is_finite() => {
                    bail!("mask_with must be a finite number");
                }
                _ => None,
            },
            MaskOperation::Partial { mask_with, .. } => Some(mask_with),
        };
        if self.preserve_length && !replacement.is_some_and(|value| value.chars().count() == 1) {
            bail!("mask_with must contain exactly one character when preserve_length is enabled");
        }
        if self.length == Some(0) {
            bail!("length must be greater than zero");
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
            "type": "mask_attributes", "config": {"masks": [fields]}
        }))?;
        config.validate()?;
        Ok(config)
    }

    #[test]
    fn typed_replacements_round_trip_without_conversion() {
        for value in [json!(null), json!(""), json!("null"), json!(2), json!(2.5)] {
            let config = config(json!({"mask_with": value})).unwrap();
            assert_eq!(
                config.to_json_value().unwrap()["masks"][0]["mask_with"],
                value
            );
        }
        let missing = json!({"table": "record", "attribute_key": "x", "operation": "full"});
        assert!(serde_json::from_value::<MaskRule>(missing).is_err());
    }

    #[test]
    fn replacement_schema_keeps_null_explicit_without_a_default() {
        let schema = serde_json::to_value(MaskValue::schema()).unwrap();
        assert_eq!(schema["anyOf"][3], json!({"type": "null"}));
        let config = serde_json::to_value(MaskRule::schema()).unwrap();
        let common = &config["allOf"][1];
        assert_eq!(
            common["properties"]["length"]["minimum"].as_f64(),
            Some(1.0)
        );
        assert!(
            !common["required"]
                .as_array()
                .unwrap()
                .contains(&json!("length"))
        );
        let operations = serde_json::to_value(MaskOperation::schema()).unwrap();
        for variant in operations["oneOf"].as_array().unwrap() {
            assert!(
                variant["required"]
                    .as_array()
                    .unwrap()
                    .contains(&json!("mask_with"))
            );
            if variant["properties"]["operation"]["enum"][0] == "partial" {
                assert_eq!(variant["properties"]["mask_with"]["type"], "string");
                assert!(
                    variant["required"]
                        .as_array()
                        .unwrap()
                        .contains(&json!("value_regex"))
                );
            } else {
                assert!(variant["properties"].get("value_regex").is_none());
            }
        }
    }

    #[test]
    fn partial_fields_are_required_strings_and_keep_the_rule_format() {
        for replacement in [json!("*"), json!(""), json!("[REDACTED]")] {
            let fields = json!({"table": "record", "attribute_key": "email",
                "operation": "partial", "value_regex": "(secret)", "mask_with": replacement,
                "preserve_length": false});
            let config: MaskRule = serde_json::from_value(fields.clone()).unwrap();
            assert!(
                matches!(&config.operation, MaskOperation::Partial { mask_with, .. }
                if mask_with == replacement.as_str().unwrap())
            );
            config.validate().unwrap();
            assert_eq!(serde_json::to_value(&config).unwrap(), fields);
            let yaml = serde_yaml_ng::to_string(&config).unwrap();
            let restored: MaskRule = serde_yaml_ng::from_str(&yaml).unwrap();
            assert_eq!(
                serde_json::to_value(restored).unwrap(),
                serde_json::to_value(config).unwrap()
            );
        }
        for replacement in [json!(null), json!(2), json!(2.5), json!(true)] {
            assert!(
                serde_json::from_value::<MaskRule>(json!({
                    "table": "record", "attribute_key": "email", "operation": "partial",
                    "value_regex": "x", "mask_with": replacement
                }))
                .is_err()
            );
            let yaml = format!(
                "table: record\nattribute_key: email\noperation: partial\nvalue_regex: x\nmask_with: {replacement}\n"
            );
            assert!(serde_yaml_ng::from_str::<MaskRule>(&yaml).is_err());
        }
        for fields in [
            json!({"value_regex": "x"}),
            json!({"mask_with": "*"}),
            json!({"value_regex": null, "mask_with": "*"}),
        ] {
            let mut base =
                json!({"table": "record", "attribute_key": "email", "operation": "partial"});
            base.as_object_mut()
                .unwrap()
                .extend(fields.as_object().unwrap().clone());
            assert!(serde_json::from_value::<MaskRule>(base).is_err());
        }
    }

    #[test]
    fn numeric_literals_accept_decimal_and_exponent_notation() {
        for literal in ["2", "2.50", "2.5e-3", "-1.25", "9223372036854775807"] {
            let json = format!(
                r#"{{"table":"record","attribute_key":"x","operation":"full","mask_with":{literal}}}"#
            );
            let config: MaskRule = serde_json::from_str(&json).unwrap();
            config.validate().unwrap();
            let mut processor: Config = serde_json::from_str(&format!(
                r#"{{"type":"mask_attributes","config":{{"masks":[{json}]}}}}"#
            ))
            .unwrap();
            processor.validate().unwrap();
        }
    }

    #[test]
    fn yaml_preserves_null_and_empty_replacement_values() {
        for literal in ["null", "''", "2", "'[REDACTED]'"] {
            let yaml = format!(
                "type: mask_attributes\nconfig:\n  masks:\n    - table: record\n      attribute_key: email\n      operation: full\n      mask_with: {literal}\n"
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
    fn multiple_rules_round_trip_and_reject_empty_or_duplicate_destinations() {
        let rule = json!({"table": "record", "attribute_key": "email",
            "operation": "full", "mask_with": "[REDACTED]"});
        let mut other = rule.clone();
        other["table"] = json!("resource");
        let config: MaskAttributes =
            serde_json::from_value(json!({"masks": [rule.clone(), other]})).unwrap();
        config.validate().unwrap();
        let saved = serde_json::to_value(&config).unwrap();
        let restored: MaskAttributes =
            serde_yaml_ng::from_str(&serde_yaml_ng::to_string(&config).unwrap()).unwrap();
        assert_eq!(serde_json::to_value(restored).unwrap(), saved);
        let schema = serde_json::to_value(MaskAttributes::schema()).unwrap();
        assert_eq!(schema["required"], json!(["masks"]));
        assert_eq!(schema["properties"]["masks"]["minItems"], 1);
        for (fields, message) in [
            (json!({"masks": []}), "masks must not be empty"),
            (
                json!({"masks": [rule.clone(), rule.clone()]}),
                "written twice",
            ),
            (
                json!({"masks": [rule.clone(), {
                    "table": "resource", "attribute_key": " ", "operation": "full", "mask_with": null
                }]}),
                "masks[1]",
            ),
        ] {
            let config: MaskAttributes = serde_json::from_value(fields).unwrap();
            let error = format!("{:#}", config.validate().unwrap_err());
            assert!(error.contains(message), "{error}");
        }
        for fields in [json!({}), rule, json!({"masks": [], "unexpected": true})] {
            assert!(serde_json::from_value::<MaskAttributes>(fields).is_err());
        }
    }

    #[test]
    fn invalid_configs_are_rejected_before_execution() {
        for (extra, message) in [
            (json!({"attribute_key": " "}), "attribute_key"),
            (json!({"operation": "partial"}), "value_regex"),
            (json!({"operation": "partial", "value_regex": "("}), "regex"),
            (json!({"value_regex": "x"}), "value_regex"),
            (json!({"unexpected": true}), "unexpected"),
            (
                json!({"operation": "partial", "value_regex": "x", "unexpected": true}),
                "unexpected",
            ),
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
            let error = format!("{:#}", config(extra).unwrap_err());
            assert!(error.contains(message), "{error}");
        }
        config(json!({"preserve_length": true, "mask_with": "🔒"})).unwrap();
        let bounded = config(json!({"preserve_length": true, "length": 2})).unwrap();
        assert_eq!(bounded.to_json_value().unwrap()["masks"][0]["length"], 2);
    }
}
