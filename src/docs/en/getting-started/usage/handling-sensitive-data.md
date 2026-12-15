---
description: Mask or remove sensitive telemetry attributes before sending them to a sink, including partial masking and character limits.
---

# Handling Sensitive Data

Use a `mask_attributes` [processor](../../introduction/concepts/processor) to replace sensitive attribute values before they reach a [sink](../../introduction/concepts/sink). It works on logs, traces, and metrics. Put multiple rules in `masks` to mask several keys across attribute tables in one processor. Each affected table is read and rebuilt once.

This guide covers values in telemetry. For the passwords, passphrases, and tokens that Patrolli stores in its configuration database, see [Secret key configuration](../deployment/single-node-with-backend#_2-start-the-node) and [Rotate Secret Keys](../deployment/rotate-secret-keys).

## Choose what to mask

Select the table that contains the attribute:

- `record`: log record attributes, span attributes, or metric metadata.
- `scope`: attributes of the instrumentation scope.
- `resource`: attributes of the resource, including host and item details.

::: warning Prometheus labels and metric data points
`mask_attributes` does not mask data-point or exemplar attributes. The Prometheus monitor stores scraped labels on data points, so a `record` rule for `email` leaves the `email` label in `requests{email="john@example.com"}` visible at the sink. Remove or redact sensitive labels at the source before scraping.
:::

Each masking rule has its own `table`, `attribute_key`, and replacement settings. `attribute_key` is an exact, case-sensitive key. For example, `email` does not match `Email`, and `user.email` is a literal attribute key. Masking does not scan log bodies, span names, or other fields outside these attribute tables. A copy of the same value under another key needs its own rule.

The `masks` list must not be empty, and each table/key pair may appear only once. Every rule reads the incoming values. For older configs with masking fields directly under `config`, move those fields into one entry under `config.masks`.

## Replace an entire value

This processor replaces the `api.token` attribute with the literal string `[REDACTED]`:

```yaml
processors:
  - id: 019c98c8-5512-70a2-906e-7ccd03618712
    name: mask-api-token
    type: mask_attributes
    config:
      masks:
        - table: record
          attribute_key: api.token
          operation: full
          mask_with: '[REDACTED]'
```

With `operation: full` and `preserve_length: false` (the default), the replacement can be a string, a finite number, or `null`. It replaces an existing value regardless of its type. Use `mask_with: ''` for an empty string, `mask_with: null` for a null value, or `mask_with: 0` for a number. Quoted `'null'` and `'0'` are strings. A null replacement keeps the attribute key; to remove the key, use [Drop attributes](#drop-attributes).

Do not set `value_regex` for full masking. Replacement strings are always literal: `$1` is written as `$1`, with no capture-group substitution.

## Replace part of a string

Use `operation: partial` with `value_regex` to select the text to replace. This example keeps the first character and domain of an email address, and masks the rest of its local part:

```yaml
processors:
  - id: 019c98c8-5512-70a2-906e-7ccd03618713
    name: mask-email
    type: mask_attributes
    config:
      masks:
        - table: record
          attribute_key: email
          operation: partial
          value_regex: '^[^@\s]([^@\s]*)@'
          preserve_length: true
          mask_with: '*'
        - table: record
          attribute_key: api.token
          operation: full
          mask_with: '[REDACTED]'
```

For `john@example.com`, the output is `j***@example.com`. The same processor also replaces `api.token`, with both replacements applied in one rebuild of the record attribute table.

When the expression has capture groups, Patrolli masks every non-empty captured group in every match. Use `(?:...)` for groups that should not be masked. When there are no capture groups, it masks each whole match. Overlapping captures are masked once; empty or unmatched groups leave the text unchanged. Text outside the selected spans stays unchanged.

For `operation: partial`, `mask_with` must be a string; numbers and `null` are rejected. With `preserve_length: false`, any string is allowed, including `''`, and each selected span becomes one copy of `mask_with` regardless of its original length. With `preserve_length: true`, the string must contain exactly one Unicode character.

## Preserve or limit the masked length

Set `preserve_length: true` to repeat `mask_with` once per selected Unicode character. The replacement must contain exactly one Unicode character, such as `'*'` or `'🔒'`. This counts Unicode characters, rather than bytes or displayed character width.

The optional `length` field limits how many characters are masked at the start of each selected span. It must be a positive integer. Omit it to mask the entire span. Characters after the limit remain visible.

For the email rule above:

| `length` | Input | Output |
| --- | --- | --- |
| Omitted | `john@example.com` | `j***@example.com` |
| `1` | `john@example.com` | `j*hn@example.com` |
| `2` | `john@example.com` | `j**n@example.com` |
| `10` | `john@example.com` | `j***@example.com` |
| `2` | `j秘密🔒n@example.com` | `j**🔒n@example.com` |

To use the two-character limit, add `length` beside `preserve_length` in the rule:

```yaml
preserve_length: true
length: 2
mask_with: '*'
```

The limit also applies to full masking with `preserve_length: true`: `john` becomes `**hn` with `length: 2`. With multiple regex matches, the limit applies separately to each selected span. `length` has no effect when `preserve_length` is `false`.

::: warning
A character limit deliberately leaves the rest of the selected text visible. Omit `length` when the whole selected span must be hidden. Preserving length also reveals how many characters the original value contained.
:::

## Masking settings

| Field | Required | Behavior |
| --- | --- | --- |
| `masks` | Yes | A non-empty list of masking rules. Each table/key pair must be unique. |

Each rule accepts:

| Field | Required | Behavior |
| --- | --- | --- |
| `table` | Yes | `record`, `scope`, or `resource`. |
| `attribute_key` | Yes | One non-empty, exact, case-sensitive key. |
| `operation` | Yes | `full` or `partial`. |
| `mask_with` | Yes | For `partial`, a string only. For `full` without length preservation, a string, finite number, or explicit `null`. With `preserve_length: true`, exactly one Unicode character is required. Booleans, arrays, and objects are rejected. |
| `value_regex` | For `partial` | A valid regular expression. Rejected for `full`. |
| `preserve_length` | No | Defaults to `false`. When `true`, repeats the replacement character over the selected text. |
| `length` | No | A positive integer that caps masked characters per selected span when `preserve_length` is `true`. |

Partial masking and length-preserving full masking only change string values. Other value types pass through unchanged. Missing keys and strings with no selected regex matches also pass through unchanged.

## Drop attributes

Use `drop_attributes` when a downstream consumer does not need the key at all. It can remove several keys from several tables in one processor:

```yaml
processors:
  - id: 019c98c8-5512-70a2-906e-7ccd03618714
    name: drop-credentials
    type: drop_attributes
    config:
      keys:
        record:
          - api.token
          - password
        resource:
          - user.email
```

## Connect and verify the pipeline

An item sends data to the processors in its `processors` field. Each later processor and sink reads from the processor IDs in its `inputs` field. To apply the combined email and token processor above, set the item's `processors` to `[019c98c8-5512-70a2-906e-7ccd03618713]` (`mask-email`) and set the sink's `inputs` to the same ID.

Every outgoing branch receives its own copy. Route each sink through all the required masking processors. A sink connected to an earlier processor receives the values as they were at that point. A sink with no inputs receives unmatched listener records and data from items with no processors; those records do not pass through this masking chain.

With a backend, open **Preview Data** on the final processor in the pipeline builder and inspect the output. Check representative values, non-string values, missing keys, and values that do not match the regex. Verify the sink output too, and keep masking processors enabled: a disabled processor passes data through unchanged.

::: warning
If masking fails, Patrolli drops the entire batch on that branch and counts every record in it as an error. This can happen if a masked column exceeds 65,536 distinct strings and writing them without dictionary encoding would require too much memory. The worker logs `attribute masking failed, batch dropped` once per failed batch without including attribute values. Pipeline preview shows the error and no output for the failed sample.
:::
