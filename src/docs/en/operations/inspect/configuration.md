# Inspection configuration

Omit `global.inspect` to disable inspection (the default). An empty map enables it. This is a startup setting; restart after changes. All YAML durations below are **milliseconds**.

```yaml
global:
  inspect:
    socket: /run/patrolli/inspect.sock
    # group: 1000
    max_connections: 8
    max_concurrent_scans: 1
    request_timeout: 5000
    max_request_bytes: 65536
    max_response_bytes: 4194304
    max_rows: 1000
    max_batch_queries: 100
    scan:
      enabled: true
      max_examined_rows: 10000
      max_duration: 500
    bgp:
      recent_events: 256
    audit: true
```

| Setting | Meaning |
|---|---|
| `socket`, `group` | Absolute socket path (under 104 bytes) and optional numeric primary group. See [security](./security). |
| `max_connections` | Simultaneous clients, 1–128. Idle connections also consume slots. |
| `max_concurrent_scans` | Concurrent expensive queries, 1 through `max_connections`. Busy requests can be rejected. |
| `request_timeout` | Overall per-connection deadline, 1–60000 ms. |
| `max_request_bytes`, `max_response_bytes` | Serialized frame limits. Requests: 256 B–1 MiB. Responses: 512 B–16 MiB. |
| `max_rows` | Default and maximum results per page, 1–10000. |
| `max_batch_queries` | Per batch, 1–1000. |
| `scan.enabled` | Allow `sample`, `scan` and `more-specific`. Disable these to restrict browsing. |
| `scan.max_examined_rows` | Work budget (1–1000000). A filter can examine many entries to find one result. |
| `scan.max_duration` | Time budget for collection queries, 1–60000 ms; individual lock windows can be shorter. |
| `bgp.recent_events` | Per-listener recent session history, 0–10000. Zero disables retention. |
| `audit` | Emit an inspection audit event through the configured logger. |

Limits apply on the daemon, independently of the client's `--timeout` and `--limit`.
