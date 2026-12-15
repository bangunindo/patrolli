# Lookup tables

```sh
patrolli inspect lookup list
patrolli inspect lookup describe interfaces
patrolli inspect lookup get interfaces --key device=192.0.2.1 --key ifindex=42
patrolli inspect lookup validate interfaces --key device=192.0.2.1 --key ifindex=42
```

`list` shows source, index, health, row count, index entries and capacity. `describe TABLE` shows the resolved schema, including types inferred at file load. Prefix indexes may share a row between many prefixes. `index_entries` counts each prefix.

Specify every hash key by name. The daemon parses values as the live schema requires. `validate` checks the probe shape and types before searching. For prefix tables, supply partition keys and [an IP or CIDR](./prefix-lookups).

On a hit, `row` contains typed values. `null` is a matched empty cell; it does not mean a miss. `age_ms` is the age of a mutable row, and `expires_in_ms` is the time until it becomes eligible for TTL removal. Removal happens on a sweep.

## Why did a file reload fail?

```sh
patrolli inspect lookup load geo
patrolli inspect lookup stats geo
patrolli inspect lookup usage geo
```

`load` reports generation, installation and check times, skipped rows, failure counts and the last error. A degraded table can still answer from its last good generation. `NOT_LOADED` means no generation has succeeded. `stats` shows processor totals; `usage` separates them by processor. Inspection probes do not add to these counters.

## Why are collected rows disappearing?

```sh
patrolli inspect lookup capacity interfaces
patrolli inspect lookup shards interfaces
patrolli inspect lookup watch interfaces --key device=192.0.2.1 --key ifindex=42
```

Check TTL, `rows_expired`, rejected writes, deletes and the configured producer. An exhausted cap rejects new rows; existing rows may still update. `shards` shows the distribution of mutable storage and interned strings. `watch` repeats a probe every two seconds by default. Age fields can change between polls.

## Browse a limited set of rows

```sh
patrolli inspect lookup sample geo --limit 5
patrolli inspect lookup scan routes --filter 'origin_as=15169' \
  --columns prefix,origin_as,next_hop --limit 20 --json
```

Samples follow index order. A filtered page may be empty but have a `next_cursor`. Continue with the same arguments and `--cursor N`. Inserts, withdrawals and reloads can change offsets; pages are not a frozen snapshot.

For mutable tables, each scan holds read locks for a short window (target: 5 ms). Reaching a deep offset may exhaust that window before the scan can return another row. If you get exit 7, narrow the search with `more-specific` and partition keys, or use [batch probes](./scripting) for known keys.
