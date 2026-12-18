# Inspect a running node

`patrolli inspect` reads one running daemon through a local Unix socket. Run it on
the node processing the record. The client needs access to the socket but no
daemon config, database password or JWT secret.

## Enable inspection

Add `inspect` under `global` in the local or backend YAML and restart the daemon.
Omitting it disables inspection. An empty map enables the defaults:

```yaml
global:
  inspect: {}
```

The default socket is `/run/patrolli/inspect.sock`. Its directory must be owned
by the daemon, free of symlinks and writable only by the owner. The daemon can
create the last directory if its parent is writable. For a read-only container
filesystem, mount a private writable runtime directory.

Run the client as the daemon user, for example:

```sh
docker exec patrolli /patrolli inspect status
kubectl exec patrolli-0 -c patrolli -- /patrolli inspect status
```

## Check the node

```sh
patrolli inspect status
patrolli inspect cache summary
patrolli inspect channel list
```

- `status` shows process identity, uptime and mode. In backend mode, `active`
  means the node holds the main lock. Wait for `cache_ready: true` before
  reading inventory or tables. A standby or initializing node returns
  `CACHE_INACTIVE` for those reads. Retry if the epoch changes during a query.
- `cache summary` counts objects held on this node.
- `channel list` shows queue lengths and capacities for processors, sinks and
  forwarding. Memory queues count batches. Disk queues count stored payload
  bytes against `max_disk_size`, including unacknowledged write-through
  deliveries. Files can occupy more space until compaction. Check
  `snapshot_age_ms` for freshness. The first snapshot can take one internal
  metrics interval.

## Check a lookup

```sh
patrolli inspect lookup list
patrolli inspect lookup describe host_owners
patrolli inspect lookup get host_owners --key tenant=west --key hostname=edge
```

`list` shows table IDs, sources, health and row counts. Several prefixes can
share one stored row, so `index_entries` may exceed `rows`. Use the UUID if a
name is ambiguous. An existing table ID takes precedence over a matching name.
`describe` shows the resolved schema, load or capacity information and usage
counters. If a file reload fails, the schema and probes reflect the last
successful load. Probes do not increment usage counters.

Supply each hash key or partition column once with `--key NAME=VALUE`. In the
column name, write `\=` for `=` and `\\` for a backslash. The first unescaped
`=` separates the name from the value. Everything after it is literal. Use
single quotes so the shell preserves the backslashes:

| Column name | Value | Argument |
| --- | --- | --- |
| `tenant=id` | `west=1` | `--key 'tenant\=id=west=1'` |
| `site\` | `eu\west` | `--key 'site\\=eu\west'` |

For a prefix table, add either `--point` for the narrowest containing prefix
or `--prefix` for an exact network:

```sh
patrolli inspect lookup get geo --point 10.2.3.4
patrolli inspect lookup get geo --prefix 10.2.3.0/24
patrolli inspect lookup get routes --key router=192.0.2.1 --key vrf=global --point 203.0.113.9
```

If `geo` contains only `10.0.0.0/8`, the first query hits that network and the
second misses. Check `matched_prefix` because a default route also counts as a
hit. A `null` cell in a matched row is different from a miss. Non-finite
doubles appear as the strings `NaN`, `Infinity` and `-Infinity`.

## Options and exit codes

`--socket PATH` overrides `PATROLLI_INSPECT_SOCKET` and the default socket.
`--timeout 6s` sets the client deadline. `--json` prints the response with
`version`, `code`, `data` and an optional `error`:

```sh
patrolli inspect --json lookup describe host_owners | jq '.data.schema'
```

| Exit | Meaning |
| ---: | --- |
| 0 | Success |
| 1 | Internal or output error |
| 2 | Invalid arguments, key or request |
| 3 | Lookup miss (`data.result` is `MISS`) |
| 4 | Table not found on this node |
| 5 | Permission denied |
| 6 | Socket unavailable or connection closed |
| 7 | Timeout or size limit |
| 8 | Cache inactive or table not loaded |
| 9 | Protocol version mismatch |

## Socket access and limits

The socket defaults to `0600`. A numeric `group` changes it to `0660`. The
daemon accepts its own UID, root or the configured effective primary GID.
Supplementary group membership alone is insufficient. The group also needs
directory traversal permission. Leave the sibling `.lock` file in place; it
coordinates recovery after a crash.

Socket access reveals raw lookup data. With `audit: true`, the daemon logs the
command, UID, GID, exit code and elapsed time at `info` on
`patrolli::inspect::audit`. Keys and results are excluded.

These are the startup defaults. Server limits apply independently of `--timeout`.

```yaml
global:
  inspect:
    socket: /run/patrolli/inspect.sock
    # group: 1000
    max_connections: 8
    request_timeout: 5000    # milliseconds
    max_request_bytes: 65536
    max_response_bytes: 4194304
    audit: true
```
