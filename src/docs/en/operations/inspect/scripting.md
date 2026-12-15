# Scripting the inspector

`--json` returns a versioned envelope with `version`, `code`, `data` and optional `error` or `next_cursor`. A lookup miss returns data with `result: "MISS"` and exit status 3. `--format jsonl` emits one result per line. CSV emits one header and escaped rows. Use JSON for nested data and pagination.

```sh
docker exec patrolli /patrolli inspect lookup get routes \
  --key router=192.0.2.1 --key vrf=global --point 203.0.113.9 \
  --json | jq '.data.row.origin_as'
```

## Batch probes

Use a JSON array or one object per line. Each object accepts `key` (an array of `name=value` strings), `point` or `prefix`, and an optional `columns` array. Shared `--key` and `--columns` values apply when a probe omits its keys or columns. Selecting only the columns you need helps wide rows fit the batch response budget.

```sh
docker exec -i patrolli /patrolli inspect lookup batch routes \
  --key router=192.0.2.1 --key vrf=global --format jsonl <<'JSON'
{"point":"203.0.113.9"}
{"prefix":"2001:db8::/32"}
JSON
```

A batch can succeed with individual misses. Check each nested response's `code`. `--input path.json` reads a file in the **client's** filesystem. Watch mode repeats independent requests; `--changes-only` suppresses changes to top-level ages and countdowns, but compares the values inside the matched row.

## Exit codes

| Code | Meaning |
|---:|---|
| 0 | Completed successfully |
| 1 | Internal or output error |
| 2 | Invalid arguments, key or request |
| 3 | No matching row or listener candidate |
| 4 | Object not found |
| 5 | Permission denied or scans disabled |
| 6 | Socket unavailable, disabled or connection closed |
| 7 | Timeout or resource limit |
| 8 | Inactive cache, unloaded table or failed health check |
| 9 | Protocol mismatch |

## Shell completions

```sh
patrolli inspect completions bash > patrolli.bash
patrolli inspect completions zsh > _patrolli
patrolli inspect completions fish > patrolli.fish
```

Generate these locally without a daemon. Load the resulting file according to your shell's completion conventions.
