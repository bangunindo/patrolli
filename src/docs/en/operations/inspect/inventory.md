# Inventory and listeners

```sh
patrolli inspect cache summary
patrolli inspect cache consistency
patrolli inspect host get edge-1
patrolli inspect endpoint get edge-snmp
```

`summary` counts local cache objects. `consistency` checks references among items, endpoints, hosts, listeners, processors and tables. A warning identifies the referencing object and missing target. Repeat after a configuration reload before treating it as persistent. `unknown` means the check could not finish within its budget.

`--limit` controls the number of findings shown per page. Use `--json` and follow `next_cursor` with `--cursor` for further findings. Each reference checked counts toward `scan.max_examined_rows`, even when the target exists.

An endpoint lookup shows its host association and address without returning transport credentials. Inventory on a backend node reflects that node's assignments.

## Why is an item failing?

```sh
patrolli inspect item list --filter 'state=failing' --limit 20
patrolli inspect item get edge-uptime
patrolli inspect item schedule edge-uptime
```

`item list` walks items by name, then UUID. A filtered page can be empty and still have a `next_cursor`. If the scan cannot advance before its deadline, it returns exit code 7.

Check the last failure, last success, record counts and drop counters. `schedule` shows the next check, retries, timeout and last scheduling lag. A listener item has no scheduled monitor check. Counters start when the item entered the local cache.

## Why didn't a listener match?

```sh
patrolli inspect listener get flows
patrolli inspect listener match flows --source-ip 192.0.2.1 \
  --attr tenant=west --verbose
```

`get` reports the configured worker count, number of candidate items and latest intake statistics. `match` evaluates one synthetic record. Use the same [structured input](./lookup-troubleshooting) as `lookup test` for typed attributes. `--source-ip` sets `source.address`.

The first matching candidate is `selected`. In verbose mode later candidates may match without being selected. Compare the configured endpoint IP and the supplied source. `route` indicates the planned local action or forwarding decision; no record is actually delivered. Use the returned processor IDs to [trace routing](./processors).

If the resource already carries a valid `patrolli.item.id` UUID, `match` reports that assignment with `preassigned: true` and `matches: null`. It skips candidate matching, even in verbose mode. An unresolved UUID passes through with no item processors.
