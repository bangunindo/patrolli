// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use crate::attr_write::{self, Write};
use anyhow::{Context, Result, anyhow};
use arrow::array::{ArrayRef, AsArray, BooleanArray, DictionaryArray, PrimitiveArray, RecordBatch};
use arrow::compute::filter;
use arrow::datatypes::{ArrowDictionaryKeyType, ArrowNativeType, UInt16Type};
use arrow::downcast_dictionary_array;
use otel_arrow_dfe_pdata::schema::consts;
use patrolli::cache::lookup_table::cell::CellRef;
use patrolli::config::processor::AttributeTable;
use patrolli::config::processor::mask_attributes::{
    MaskAttributes, MaskOperation, MaskRule, MaskValue,
};
use patrolli::payload::{Payload, Value, attr};
use rustc_hash::FxHashMap;
use std::borrow::Cow;
use std::sync::Arc;

pub(super) fn mask_attributes(mut pl: Payload, config: &MaskAttributes) -> Result<Payload> {
    for table in [
        AttributeTable::Record,
        AttributeTable::Scope,
        AttributeTable::Resource,
    ] {
        let payload_type = attr_write::attrs_payload_type(&pl.data, &table);
        let Some(batch) = pl.data.get(payload_type) else {
            continue;
        };
        let rules: FxHashMap<_, _> = config
            .masks
            .iter()
            .filter(|rule| rule.table == table)
            .map(|rule| (rule.attribute_key.as_str(), rule))
            .collect();
        if rules.is_empty() {
            continue;
        }
        let merged =
            mask_rows(batch, &rules).with_context(|| format!("masking {table:?} attributes"))?;
        // IPC writes entire dictionaries, even for slices with no matching rows.
        let batch = merged.as_ref().unwrap_or(batch);
        let columns = batch
            .columns()
            .iter()
            .map(|column| {
                downcast_dictionary_array!(column => compact_dictionary(column), _ => Ok(column.clone()))
            })
            .collect::<Result<Vec<_>>>()
            .context("compacting masked attribute dictionaries")?;
        let batch = RecordBatch::try_new(batch.schema(), columns)
            .context("rebuilding masked attributes")?;
        pl.data
            .set(payload_type, batch)
            .context("setting masked attributes")?;
    }
    Ok(pl)
}

fn compact_dictionary<K: ArrowDictionaryKeyType>(dict: &DictionaryArray<K>) -> Result<ArrayRef> {
    let used = dict.occupancy();
    if used.count_set_bits() == dict.values().len() {
        return Ok(Arc::new(dict.clone()));
    }

    // Filter in dictionary order so each new index is at most its original index.
    let mut remap = vec![K::Native::default(); dict.values().len()];
    for (new, old) in used.set_indices().enumerate() {
        remap[old] = K::Native::usize_as(new);
    }
    let keys: PrimitiveArray<K> = dict.keys_iter().map(|key| key.map(|i| remap[i])).collect();
    let values = filter(dict.values(), &BooleanArray::new(used, None))?;
    Ok(Arc::new(DictionaryArray::try_new(keys, values)?))
}

fn mask_rows(
    batch: &RecordBatch,
    rules: &FxHashMap<&str, &MaskRule>,
) -> Result<Option<RecordBatch>> {
    let keys = attr::StrCol::try_new(
        batch
            .column_by_name(consts::ATTRIBUTE_KEY)
            .ok_or_else(|| anyhow!("missing attribute key column"))?
            .as_ref(),
    )?;
    if !keys.may_hold_any(rules.keys().copied()) {
        return Ok(None);
    }
    let parents = batch
        .column_by_name(consts::PARENT_ID)
        .and_then(|column| column.as_primitive_opt::<UInt16Type>())
        .ok_or_else(|| anyhow!("missing UInt16 attribute parent column"))?;
    let needs_strings = rules.values().any(|rule| {
        rule.preserve_length || matches!(rule.operation, MaskOperation::Partial { .. })
    });
    let values = needs_strings
        .then(|| attr::AttrValueCols::try_new(batch))
        .transpose()?;
    let mut replacements = Vec::new();
    for (row, parent) in parents.iter().enumerate() {
        if parent.is_none() || !keys.is_valid(row) {
            continue;
        }
        let Some(rule) = rules.get(keys.value(row)) else {
            continue;
        };
        let replacement = match &rule.operation {
            MaskOperation::Full { mask_with } if !rule.preserve_length => {
                Some(Cow::Borrowed(mask_with))
            }
            _ => {
                let Some(value) = values.as_ref().and_then(|v| v.value_at_or_null(row)) else {
                    continue;
                };
                match value {
                    Value::String(value) => mask_text(value.as_str(), rule)
                        .map(|value| Cow::Owned(MaskValue::String(value))),
                    _ => None,
                }
            }
        };
        if let Some(replacement) = replacement {
            replacements.push((row, replacement));
        }
    }
    let rows: Vec<_> = replacements.iter().map(|(row, _)| *row).collect();
    let writes: Vec<_> = replacements
        .iter()
        .map(|(row, value)| Write {
            parent: parents.value(*row),
            key: keys.value(*row),
            cell: match value.as_ref() {
                MaskValue::String(v) => CellRef::String(v),
                MaskValue::Integer(v) => CellRef::Integer(*v),
                MaskValue::Double(v) => CellRef::Double(*v),
                MaskValue::Null => CellRef::Null,
            },
        })
        .collect();
    attr_write::replace_rows(batch, &rows, &writes)
}

fn mask_text(value: &str, config: &MaskRule) -> Option<String> {
    let replacement = match &config.operation {
        MaskOperation::Full {
            mask_with: MaskValue::String(value),
        }
        | MaskOperation::Partial {
            mask_with: value, ..
        } => value,
        _ => return None,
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
    let MaskOperation::Partial { value_regex, .. } = &config.operation else {
        return Some(render(value));
    };
    let mut spans = Vec::new();
    for captures in value_regex.0.captures_iter(value) {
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
    use arrow::datatypes::DataType;
    use otel_arrow_dfe_pdata::otlp::attributes::AttributeValueType;
    use otel_arrow_dfe_pdata::schema::consts;
    use patrolli::config::processor::{Config, Processor};
    use serde_json::{Value as Json, json};
    use uuid::Uuid;

    fn config(extra: Json) -> MaskAttributes {
        let mut base = json!({"table": "record", "attribute_key": "email",
            "operation": "full", "preserve_length": false, "mask_with": "*"});
        base.as_object_mut()
            .unwrap()
            .extend(extra.as_object().unwrap().clone());
        let config: MaskAttributes = serde_json::from_value(json!({"masks": [base]})).unwrap();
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
                mask_text(input, &config.masks[0]).as_deref(),
                Some(expected),
                "{pattern}"
            );
        }
        for (pattern, input) in [(r"\d+", "abc"), (r"()", "abc"), (r"(x)?y", "y"), (".*", "")] {
            let config = config(json!({"operation": "partial", "value_regex": pattern}));
            assert!(mask_text(input, &config.masks[0]).is_none());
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
            assert_eq!(
                mask_text(input, &config.masks[0]).as_deref(),
                Some(expected)
            );
        }
        let full = config(json!({"preserve_length": true, "length": 2}));
        assert_eq!(mask_text("john", &full.masks[0]).as_deref(), Some("**hn"));
        let literal = config(json!({"operation": "partial", "value_regex": "^.(.*)$",
            "preserve_length": false, "length": 2, "mask_with": "[REDACTED]"}));
        assert_eq!(
            mask_text("john", &literal.masks[0]).as_deref(),
            Some("j[REDACTED]")
        );
        let repeated = config(json!({"operation": "partial", "value_regex": "x=(\\w+)",
            "preserve_length": true, "length": 2}));
        assert_eq!(
            mask_text("x=abc x=de", &repeated.masks[0]).as_deref(),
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
            assert_eq!(
                mask_text(input, &config.masks[0]).as_deref(),
                Some(expected)
            );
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
            let out = mask_attributes(pl, &config).unwrap();
            let batch = out
                .data
                .get(attr_write::attrs_payload_type(
                    &out.data,
                    &config.masks[0].table,
                ))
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
    fn full_replacement_masks_bytes_maps_and_arrays() {
        use arrow::array::{Array, AsArray};
        use otel_arrow_dfe_pdata::encode::encode_logs_otap_batch;
        use otel_arrow_dfe_pdata::proto::opentelemetry::{
            common::v1::{
                AnyValue, ArrayValue, KeyValue, KeyValueList, any_value::Value as OtlpValue,
            },
            logs::v1::{LogRecord, LogsData, ResourceLogs, ScopeLogs},
        };

        let kv = |key: &str, value| KeyValue {
            key: key.into(),
            value: Some(AnyValue { value: Some(value) }),
        };
        let secret = OtlpValue::StringValue("john@gmail.com".into());
        let records = [
            OtlpValue::BytesValue(b"john@gmail.com".to_vec()),
            OtlpValue::KvlistValue(KeyValueList {
                values: vec![kv("nested", secret.clone())],
            }),
            OtlpValue::ArrayValue(ArrayValue {
                values: vec![AnyValue {
                    value: Some(secret),
                }],
            }),
        ]
        .into_iter()
        .map(|value| LogRecord {
            time_unix_nano: 1,
            attributes: vec![
                kv("email", value.clone()),
                kv("email", value),
                kv("Email", OtlpValue::StringValue("keep".into())),
                kv("other", OtlpValue::StringValue("keep".into())),
            ],
            ..Default::default()
        })
        .collect();
        let logs = LogsData {
            resource_logs: vec![ResourceLogs {
                scope_logs: vec![ScopeLogs {
                    log_records: records,
                    ..Default::default()
                }],
                ..Default::default()
            }],
        };
        let pl = Payload::new(encode_logs_otap_batch(&logs).unwrap());
        let batch = attr::get_record_attr(&pl).unwrap();
        let types = batch
            .column_by_name(consts::ATTRIBUTE_TYPE)
            .unwrap()
            .as_primitive::<arrow::datatypes::UInt8Type>();
        for ty in [
            AttributeValueType::Bytes,
            AttributeValueType::Map,
            AttributeValueType::Slice,
        ] {
            assert_eq!(types.iter().filter(|v| *v == Some(ty as u8)).count(), 2);
        }
        for replacement in [json!("[REDACTED]"), json!(null), json!(2), json!(2.5)] {
            let mut config = config(json!({"mask_with": replacement}));
            config.masks.push(
                self::config(json!({"attribute_key": "other",
                "operation": "partial", "value_regex": "^k", "mask_with": "K"}))
                .masks
                .remove(0),
            );
            let ty = attr_write::attrs_payload_type(&pl.data, &config.masks[0].table);
            let out = mask_attributes(pl.clone(), &config).unwrap();
            assert_eq!(out.num_items(), pl.num_items());
            let batch = out.data.get(ty).unwrap();
            assert_eq!(batch.num_rows(), pl.data.get(ty).unwrap().num_rows());
            let values = attr::parent_id_typed_values(batch, "email", true).unwrap();
            assert_eq!(values.len(), 3, "replacement: {replacement}");
            for parent in values.parents() {
                assert!(match (&replacement, values.get(parent).unwrap()) {
                    (Json::Null, Value::Null) => true,
                    (Json::String(s), Value::String(v)) => s == v.as_str(),
                    (Json::Number(n), Value::Int64(v)) => n.as_i64() == Some(*v),
                    (Json::Number(n), Value::Double(v)) => n.as_f64() == Some(*v),
                    _ => false,
                });
            }
            for name in [consts::ATTRIBUTE_BYTES, consts::ATTRIBUTE_SER] {
                let column = batch.column_by_name(name).unwrap();
                assert_eq!(column.logical_null_count(), batch.num_rows(), "{name}");
                let values = if matches!(column.data_type(), DataType::Dictionary(_, _)) {
                    column.as_any_dictionary().values()
                } else {
                    column
                };
                assert!(
                    values
                        .as_binary::<i32>()
                        .values()
                        .windows(b"john@gmail.com".len())
                        .all(|value| value != b"john@gmail.com"),
                    "{name} retains the original value"
                );
            }
            for (key, expected) in [("Email", "keep"), ("other", "Keep")] {
                assert_eq!(
                    crate::test_payloads::attr_strs(&out, ty, key),
                    [expected; 3]
                );
            }
        }
        for extra in [
            json!({"preserve_length": true}),
            json!({"operation": "partial", "value_regex": ".+"}),
        ] {
            let config = config(extra);
            let ty = attr_write::attrs_payload_type(&pl.data, &config.masks[0].table);
            let out = mask_attributes(pl.clone(), &config).unwrap();
            assert_eq!(out.data.get(ty), pl.data.get(ty));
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
            let out = mask_attributes(pl.clone(), &config).unwrap();
            let ty = attr_write::attrs_payload_type(&out.data, &config.masks[0].table);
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

    fn dictionary_logs(other: &str, repeats: usize) -> Payload {
        use arrow::array::{StringArray, UInt8Array, UInt16Array};
        use otel_arrow_dfe_pdata::proto::opentelemetry::arrow::v1::ArrowPayloadType;

        let mut pl = crate::test_payloads::logs(1);
        let mut indices = vec![1u16; repeats + 1];
        indices[0] = 0;
        let indices = UInt16Array::from(indices);
        let dict = |values: Vec<&str>| -> ArrayRef {
            Arc::new(
                DictionaryArray::<UInt16Type>::try_new(
                    indices.clone(),
                    Arc::new(StringArray::from(values)),
                )
                .unwrap(),
            )
        };
        let batch = RecordBatch::try_from_iter([
            (consts::ATTRIBUTE_KEY, dict(vec!["email", "other"])),
            (
                consts::ATTRIBUTE_STR,
                dict(vec!["discarded@example.com", other]),
            ),
            (
                consts::PARENT_ID,
                Arc::new(UInt16Array::from(vec![0; repeats + 1])),
            ),
            (
                consts::ATTRIBUTE_TYPE,
                Arc::new(UInt8Array::from(vec![
                    AttributeValueType::Str as u8;
                    repeats + 1
                ])),
            ),
        ])
        .unwrap();
        pl.data.set(ArrowPayloadType::LogAttrs, batch).unwrap();
        pl
    }

    #[test]
    fn no_match_slices_discard_unreferenced_secrets_from_disk_ipc() {
        use patrolli::chan::Codec;

        let mut pl = dictionary_logs("keep", 1);
        let ty = attr_write::attrs_payload_type(&pl.data, &AttributeTable::Record);
        let slice = pl.data.get(ty).unwrap().slice(1, 1);
        pl.data.set(ty, slice).unwrap();
        let contains_secret = |pl: &Payload| {
            let mut ipc = Vec::new();
            pl.encode(&mut ipc, false).unwrap();
            let secret = b"discarded@example.com";
            ipc.windows(secret.len()).any(|bytes| bytes == secret)
        };
        assert!(contains_secret(&pl));
        for extra in [
            json!({"attribute_key": "absent"}),
            json!({"attribute_key": "other", "operation": "partial", "value_regex": "nothing"}),
        ] {
            let out = mask_attributes(pl.clone(), &config(extra)).unwrap();
            assert!(!contains_secret(&out));
            assert_eq!(crate::test_payloads::attr_strs(&out, ty, "other"), ["keep"]);
        }
    }

    #[test]
    fn masking_keeps_large_repeated_values_dictionary_encoded() {
        let large = "x".repeat(64 * 1024);
        let repeats = 16_384;
        let pl = dictionary_logs(&large, repeats);
        let rules = config(json!({}));
        let (out, allocated) = crate::test_alloc::measure(|| mask_attributes(pl, &rules).unwrap());
        // Allow space for Arrow buffers and row selections, but never 1 GiB of repeated text.
        assert!(
            allocated.bytes < 16 * large.len() + 128 * repeats,
            "{allocated:?}"
        );
        let values = attr::get_record_attr(&out)
            .unwrap()
            .column_by_name(consts::ATTRIBUTE_STR)
            .unwrap();
        assert_eq!(values.as_any_dictionary().values().len(), 2);
        let strings = attr::StrCol::try_new(values.as_ref()).unwrap();
        assert_eq!(strings.value(0), "*");
        assert_eq!(strings.value(repeats), large);
    }

    #[test]
    fn multiple_masks_share_a_table_with_fewer_allocations_than_a_chain() {
        let attrs = [
            ("email", "john@example.com"),
            ("token", "secret"),
            ("other", "keep"),
        ];
        let records = vec![attrs.as_slice(); 128];
        let pl = logs_with_attrs(&[], &[], &records);
        let configs = [
            config(json!({"operation": "partial", "value_regex": "^.(.*)@",
                "preserve_length": true})),
            config(json!({"attribute_key": "token", "mask_with": null})),
            config(json!({"attribute_key": "absent", "mask_with": 0})),
        ];
        let combined = MaskAttributes {
            masks: configs
                .iter()
                .map(|config| config.masks[0].clone())
                .collect(),
        };
        combined.validate().unwrap();
        let batched_input = pl.clone();
        let (out, batched) =
            crate::test_alloc::measure(|| mask_attributes(batched_input, &combined).unwrap());
        let (chained, chain) = crate::test_alloc::measure(|| {
            configs
                .iter()
                .fold(pl, |pl, config| mask_attributes(pl, config).unwrap())
        });
        assert_eq!(out.data, chained.data);
        assert!(
            batched.calls < chain.calls,
            "batched: {batched:?}, chain: {chain:?}"
        );
        let ty = attr_write::attrs_payload_type(&out.data, &AttributeTable::Record);
        assert_eq!(
            crate::test_payloads::attr_strs(&out, ty, "email"),
            ["j***@example.com"; 128]
        );
        assert_eq!(
            crate::test_payloads::attr_strs(&out, ty, "other"),
            ["keep"; 128]
        );
        let values =
            attr::parent_id_typed_values(out.data.get(ty).unwrap(), "token", true).unwrap();
        assert_eq!(values.len(), 128);
        assert!(
            values
                .parents()
                .all(|parent| matches!(values.get(parent), Some(Value::Null)))
        );
    }

    #[test]
    fn partial_masking_handles_each_duplicate_row_independently() {
        let pl = logs_with_attrs(
            &[],
            &[],
            &[
                &[("email", "secret"), ("email", "keep")],
                &[("email", "keep"), ("email", "secret")],
            ],
        );
        let config = config(json!({"operation": "partial", "value_regex": "secret",
            "mask_with": "[REDACTED]"}));
        let ty = attr_write::attrs_payload_type(&pl.data, &AttributeTable::Record);
        let out = mask_attributes(pl, &config).unwrap();
        assert_eq!(
            crate::test_payloads::attr_strs(&out, ty, "email"),
            ["[REDACTED]", "keep", "keep", "[REDACTED]"]
        );
    }

    #[test]
    fn duplicate_rows_preserve_their_own_text_and_length() {
        let pl = logs_with_attrs(&[], &[], &[&[("email", "a12"), ("email", "b345")]]);
        for (extra, expected) in [
            (
                json!({"operation": "partial", "value_regex": "\\d+"}),
                ["a*", "b*"],
            ),
            (json!({"preserve_length": true}), ["***", "****"]),
            (
                json!({"operation": "partial", "value_regex": "\\d+",
                    "preserve_length": true}),
                ["a**", "b***"],
            ),
        ] {
            let config = config(extra);
            let ty = attr_write::attrs_payload_type(&pl.data, &AttributeTable::Record);
            let out = mask_attributes(pl.clone(), &config).unwrap();
            assert_eq!(crate::test_payloads::attr_strs(&out, ty, "email"), expected);
        }
    }

    #[test]
    fn masking_and_preview_cover_each_attribute_table_for_all_signals() {
        for pl in tagged_signals() {
            for selection in [
                vec![("record", "keep")],
                vec![("scope", "lib")],
                vec![("resource", "host")],
                vec![("record", "keep"), ("scope", "lib"), ("resource", "host")],
            ] {
                let config = MaskAttributes {
                    masks: selection
                        .iter()
                        .map(|(table, key)| {
                            config(json!({"table": table, "attribute_key": key,
                            "mask_with": "[REDACTED]"}))
                            .masks
                            .remove(0)
                        })
                        .collect(),
                };
                let out = mask_attributes(pl.clone(), &config).unwrap();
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
                        let ty =
                            attr_write::attrs_payload_type(&candidate.data, &cfg.masks[0].table);
                        let values = crate::test_payloads::attr_strs(candidate, ty, other_key);
                        if selection.iter().any(|(table, _)| other_table == *table) {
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
            let out = mask_attributes(pl.clone(), &config).unwrap();
            let ty = attr_write::attrs_payload_type(&out.data, &config.masks[0].table);
            assert_eq!(out.data.get(ty), pl.data.get(ty));
        }
        let number = mask_attributes(pl, &config(json!({"mask_with": 2}))).unwrap();
        for extra in [
            json!({"preserve_length": true}),
            json!({"operation": "partial", "value_regex": ".+"}),
        ] {
            let config = config(extra);
            let out = mask_attributes(number.clone(), &config).unwrap();
            let ty = attr_write::attrs_payload_type(&out.data, &config.masks[0].table);
            assert_eq!(out.data.get(ty), number.data.get(ty));
        }
    }
}
