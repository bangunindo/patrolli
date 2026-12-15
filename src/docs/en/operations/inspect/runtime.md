# Runtime health

```sh
patrolli inspect status
patrolli inspect doctor
patrolli inspect channel list --watch 5s
```

`status` returns process version, PID, start time, uptime, local/backend mode and socket path. Backend nodes additionally report identity, role and epoch. `active` means the node holds the main lock. Wait for `cache_ready: true` before querying inventory: the configuration watcher must finish loading the current epoch first.

During initialization or standby, cache queries return `CACHE_INACTIVE` (exit 8) and `doctor` reports the cache as `unknown`. A query that spans an epoch change also returns exit 8. Retry once the new epoch is ready.

`doctor` combines cache consistency, lookup health, BGP availability, channel pressure and DNS queue checks. `pass` means the specific check succeeded, `warn` indicates something to investigate, `fail` causes exit code 8, and `unknown` means evidence was unavailable. A successful exit does not rule out warnings.

## Why is a channel filling up?

`channel list` shows `stage`, `topic`, `kind`, `length`, `capacity` and `snapshot_age_ms`. Memory lengths are queued batches; disk lengths and limits are bytes. Disk usage includes storage overhead. Data comes from the internal metrics reporter, so allow one reporting interval after starting the daemon.

If a sink topic remains close to capacity, identify its upstream processors using [the graph](./processors) and check the sink's delivery and retry logs. If the processor channel is full, check downstream topics first: a blocked sink can propagate backpressure upstream.
