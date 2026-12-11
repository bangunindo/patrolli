// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use crate::attr_write::{self, Write};
use anyhow::{Result, anyhow};
use arrow::array::RecordBatch;
use arrow::compute::cast;
use arrow::datatypes::DataType;
use patrolli::cache::lookup_table::cell::CellRef;
use patrolli::config::processor::mask_attributes::{MaskAttributes, MaskOperation, MaskValue};
use patrolli::payload::{Payload, Value, attr};
use tracing::warn;

/// Errors leave the batch unchanged and never interrupt the processor chain.
pub(super) fn mask_attributes(mut pl: Payload, config: &MaskAttributes) -> (Payload, bool) {
    match apply(&mut pl, config) {
        Ok(()) => (pl, false),
        Err(error) => {
            warn!(error = %format!("{error:#}"), "attribute masking skipped");
            (pl, true)
        }
    }
}

fn apply(pl: &mut Payload, config: &MaskAttributes) -> Result<()> {
    let payload_type = attr_write::attrs_payload_type(&pl.data, &config.table);
    let Some(batch) = pl.data.get(payload_type) else {
        return Ok(());
    };
    let values = attr::parent_id_typed_values(batch, &config.attribute_key, true)?;
    let replacements: Vec<_> = values
        .parents()
        .filter_map(|parent| {
            let value = values.get(parent)?;
            let replacement = match (config.operation, config.preserve_length, value) {
                (MaskOperation::Full, false, _) => Some(config.mask_with.clone()),
                (_, _, Value::String(value)) => {
                    mask_text(value.as_str(), config).map(MaskValue::String)
                }
                _ => None,
            }?;
            Some((parent, replacement))
        })
        .collect();
    let writes: Vec<_> = replacements
        .iter()
        .map(|(parent, value)| Write {
            parent: *parent,
            key: &config.attribute_key,
            cell: match value {
                MaskValue::String(v) => CellRef::String(v),
                MaskValue::Integer(v) => CellRef::Integer(*v),
                MaskValue::Double(v) => CellRef::Double(*v),
                MaskValue::Null => CellRef::Null,
            },
        })
        .collect();
    if let Some(merged) = attr_write::merge(batch, &writes, true)? {
        // OTAP sends dictionary values too; discard unreferenced plaintext.
        let columns = merged
            .columns()
            .iter()
            .map(|column| {
                if let DataType::Dictionary(_, value_type) = column.data_type() {
                    cast(&cast(column, value_type)?, column.data_type())
                } else {
                    Ok(column.clone())
                }
            })
            .collect::<std::result::Result<Vec<_>, _>>()?;
        let merged = RecordBatch::try_new(merged.schema(), columns)?;
        // Commit only after the replacement batch has passed Arrow validation.
        let mut data = pl.data.clone();
        data.set(payload_type, merged)
            .map_err(|e| anyhow!("set masked attributes: {e}"))?;
        pl.data = data;
    }
    Ok(())
}

fn mask_text(value: &str, config: &MaskAttributes) -> Option<String> {
    let MaskValue::String(replacement) = &config.mask_with else {
        return None;
    };
    let render = |text: &str| {
        if config.preserve_length {
            let end = text
                .char_indices()
                .nth(config.length.unwrap_or(usize::MAX))
                .map_or(text.len(), |(index, _)| index);
            format!(
                "{}{}",
                replacement.repeat(text[..end].chars().count()),
                &text[end..]
            )
        } else {
            replacement.clone()
        }
    };
    if config.operation == MaskOperation::Full {
        return Some(render(value));
    }
    let regex = &config.value_regex.as_ref()?.0;
    let mut spans = Vec::new();
    for captures in regex.captures_iter(value) {
        let first = usize::from(captures.len() > 1);
        for capture in captures.iter().skip(first).flatten() {
            // Empty captures never insert new text during partial masking.
            if !capture.is_empty() {
                spans.push((capture.start(), capture.end()));
            }
        }
    }
    if spans.is_empty() {
        return None;
    }
    spans.sort_unstable();
    let mut merged: Vec<(usize, usize)> = Vec::new();
    for (start, end) in spans {
        if let Some(last) = merged.last_mut()
            && start < last.1
        {
            last.1 = last.1.max(end);
        } else {
            merged.push((start, end));
        }
    }
    let mut out = String::with_capacity(value.len());
    let mut previous = 0;
    for (start, end) in merged {
        out.push_str(&value[previous..start]);
        out.push_str(&render(&value[start..end]));
        previous = end;
    }
    out.push_str(&value[previous..]);
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_payloads::{logs_with_attrs, tagged_signals};
    use otel_arrow_dfe_pdata::otlp::attributes::AttributeValueType;
    use otel_arrow_dfe_pdata::schema::consts;
    use patrolli::config::processor::{Config, Processor};
    use serde_json::{Value as Json, json};
    use std::sync::Arc;
    use uuid::Uuid;

    fn config(extra: Json) -> MaskAttributes {
        let mut base = json!({"table": "record", "attribute_key": "email",
            "operation": "full", "preserve_length": false, "mask_with": "*"});
        base.as_object_mut()
            .unwrap()
            .extend(extra.as_object().unwrap().clone());
        let config: MaskAttributes = serde_json::from_value(base).unwrap();
        config.validate().unwrap();
        config
    }

    #[test]
    fn partial_masks_capture_groups_and_all_matches_preserving_other_text() {
        for (pattern, input, preserve, replacement, expected) in [
            (r"\S{1}(.*)@", "john@gmail.com", true, "*", "j***@gmail.com"),
            (
                r"\.(\d+)\.(\d+)$",
                "192.168.1.100",
                false,
                "x",
                "192.168.x.x",
            ),
            (
                r"password=([^ ]*)",
                "password=abc123 password=def",
                false,
                "[REDACTED]",
                "password=[REDACTED] password=[REDACTED]",
            ),
            (r"\d+", "a12 b345", false, "x", "ax bx"),
            (r"(\d+)", "a12", false, "$1", "a$1"),
            (r"(secret)", "a secret b", false, "", "a  b"),
            (r"((ab)c)", "abc!", false, "x", "x!"),
            (r"(a)(b)", "ab", false, "x", "xx"),
            (r"(秘密)", "a秘密z", true, "🔒", "a🔒🔒z"),
        ] {
            let config = config(json!({"operation": "partial", "value_regex": pattern,
                "preserve_length": preserve, "mask_with": replacement}));
            assert_eq!(
                mask_text(input, &config).as_deref(),
                Some(expected),
                "{pattern}"
            );
        }
        for (pattern, input) in [(r"\d+", "abc"), (r"()", "abc"), (r"(x)?y", "y"), (".*", "")] {
            let config = config(json!({"operation": "partial", "value_regex": pattern}));
            assert!(mask_text(input, &config).is_none());
        }
    }

    #[test]
    fn length_limits_masked_characters_and_keeps_the_remainder() {
        for (input, length, expected) in [
            ("john", 3, "j***"),
            ("john", 2, "j**n"),
            ("john", 1, "j*hn"),
            ("john", 10, "j***"),
            ("j秘密🔒n", 2, "j**🔒n"),
        ] {
            let config = config(json!({"operation": "partial", "value_regex": "^.(.*)$",
                "preserve_length": true, "length": length}));
            assert_eq!(mask_text(input, &config).as_deref(), Some(expected));
        }
        let full = config(json!({"preserve_length": true, "length": 2}));
        assert_eq!(mask_text("john", &full).as_deref(), Some("**hn"));
        let literal = config(json!({"operation": "partial", "value_regex": "^.(.*)$",
            "preserve_length": false, "length": 2, "mask_with": "[REDACTED]"}));
        assert_eq!(mask_text("john", &literal).as_deref(), Some("j[REDACTED]"));
        let repeated = config(json!({"operation": "partial", "value_regex": "x=(\\w+)",
            "preserve_length": true, "length": 2}));
        assert_eq!(
            mask_text("x=abc x=de", &repeated).as_deref(),
            Some("x=**c x=**")
        );
    }

    #[test]
    fn full_masks_empty_strings_and_preserves_unicode_character_length() {
        for (input, preserve, replacement, expected) in [
            ("john@gmail.com", true, "*", "**************"),
            ("é秘密🔒", true, "#", "####"),
            ("", true, "*", ""),
            ("", false, "[REDACTED]", "[REDACTED]"),
            ("password=abc123", false, "[REDACTED]", "[REDACTED]"),
        ] {
            let config = config(json!({"preserve_length": preserve, "mask_with": replacement}));
            assert_eq!(mask_text(input, &config).as_deref(), Some(expected));
        }
    }

    #[test]
    fn typed_replacements_clear_previous_values_without_converting_null_to_text() {
        use arrow::array::{Array, AsArray};
        for replacement in [json!(null), json!(""), json!(2), json!(2.5)] {
            let config = config(json!({"mask_with": replacement}));
            let pl = logs_with_attrs(
                &[],
                &[],
                &[
                    &[("email", "john@gmail.com"), ("other", "keep")],
                    &[("email", "")],
                ],
            );
            let (out, errored) = mask_attributes(pl, &config);
            assert!(!errored);
            let batch = out
                .data
                .get(attr_write::attrs_payload_type(&out.data, &config.table))
                .unwrap();
            let values = attr::parent_id_typed_values(batch, "email", true).unwrap();
            assert_eq!(values.len(), 2);
            for parent in values.parents() {
                assert!(match (&replacement, values.get(parent).unwrap()) {
                    (Json::Null, Value::Null) => true,
                    (Json::String(s), Value::String(v)) => s == v.as_str(),
                    (Json::Number(n), Value::Int64(v)) => n.as_i64() == Some(*v),
                    (Json::Number(n), Value::Double(v)) => n.as_f64() == Some(*v),
                    _ => false,
                });
            }
            if replacement.is_null() {
                let types = batch
                    .column_by_name(consts::ATTRIBUTE_TYPE)
                    .unwrap()
                    .as_primitive::<arrow::datatypes::UInt8Type>();
                let strings = batch.column_by_name(consts::ATTRIBUTE_STR).unwrap();
                for row in 0..batch.num_rows() {
                    if types.value(row) == AttributeValueType::Empty as u8 {
                        assert!(strings.is_null(row));
                    }
                }
            }
        }
    }

    #[test]
    fn masked_batches_do_not_retain_plaintext_in_unused_dictionary_entries() {
        use arrow::array::AsArray;
        use arrow::datatypes::{UInt8Type, UInt16Type};
        let pl = logs_with_attrs(
            &[],
            &[],
            &[&[("email", "john@gmail.com"), ("other", "keep")]],
        );
        for replacement in [json!(null), json!("[REDACTED]")] {
            let config = config(json!({"mask_with": replacement}));
            let (out, errored) = mask_attributes(pl.clone(), &config);
            assert!(!errored);
            let ty = attr_write::attrs_payload_type(&out.data, &config.table);
            let column = out
                .data
                .get(ty)
                .unwrap()
                .column_by_name(consts::ATTRIBUTE_STR)
                .unwrap();
            let strings = if let Some(dict) = column.as_dictionary_opt::<UInt8Type>() {
                dict.values().as_string::<i32>()
            } else if let Some(dict) = column.as_dictionary_opt::<UInt16Type>() {
                dict.values().as_string::<i32>()
            } else {
                column.as_string::<i32>()
            };
            assert!(strings.iter().flatten().all(|v| v != "john@gmail.com"));
            assert_eq!(
                strings
                    .values()
                    .windows(b"john@gmail.com".len())
                    .filter(|v| *v == b"john@gmail.com")
                    .count(),
                0
            );
        }
    }

    #[test]
    fn masking_and_preview_cover_each_attribute_table_for_all_signals() {
        for pl in tagged_signals() {
            for (table, key) in [("record", "keep"), ("scope", "lib"), ("resource", "host")] {
                let config = config(
                    json!({"table": table, "attribute_key": key, "mask_with": "[REDACTED]"}),
                );
                let (out, errored) = mask_attributes(pl.clone(), &config);
                assert!(!errored);
                let processor = Arc::new(Processor {
                    id: Uuid::now_v7(),
                    name: "mask".into(),
                    config: Config::MaskAttributes(config),
                    inputs: vec![],
                });
                let (preview, skipped) = crate::preview::Chain::new(vec![processor])
                    .run(pl.clone(), &Default::default())
                    .unwrap();
                assert!(skipped.is_none());
                for candidate in [&out, &preview] {
                    assert_eq!(candidate.num_items(), pl.num_items());
                    for (other_table, other_key) in
                        [("record", "keep"), ("scope", "lib"), ("resource", "host")]
                    {
                        let cfg = self::config(json!({"table": other_table}));
                        let ty = attr_write::attrs_payload_type(&candidate.data, &cfg.table);
                        let values = crate::test_payloads::attr_strs(candidate, ty, other_key);
                        if other_table == table {
                            assert!(!values.is_empty());
                            assert!(values.iter().all(|v| v == "[REDACTED]"));
                        } else {
                            assert_eq!(values, crate::test_payloads::attr_strs(&pl, ty, other_key));
                        }
                    }
                }
            }
        }
    }

    #[test]
    fn missing_keys_no_matches_and_non_strings_pass_through() {
        let pl = logs_with_attrs(&[], &[], &[&[("email", "abc"), ("Email", "secret")]]);
        for extra in [
            json!({"attribute_key": "absent"}),
            json!({"operation": "partial", "value_regex": "\\d+"}),
        ] {
            let config = config(extra);
            let (out, errored) = mask_attributes(pl.clone(), &config);
            assert!(!errored);
            let ty = attr_write::attrs_payload_type(&out.data, &config.table);
            assert_eq!(out.data.get(ty), pl.data.get(ty));
        }
        let (number, _) = mask_attributes(pl, &config(json!({"mask_with": 2})));
        for extra in [
            json!({"preserve_length": true}),
            json!({"operation": "partial", "value_regex": ".+"}),
        ] {
            let config = config(extra);
            let (out, errored) = mask_attributes(number.clone(), &config);
            assert!(!errored);
            let ty = attr_write::attrs_payload_type(&out.data, &config.table);
            assert_eq!(out.data.get(ty), number.data.get(ty));
        }
    }
}
