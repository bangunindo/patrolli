# DNS cache

```sh
patrolli inspect dns get 8.8.8.8
patrolli inspect dns explain 8.8.8.8
patrolli inspect dns route 10.0.0.2
patrolli inspect dns pending
patrolli inspect dns stats
patrolli inspect dns forwarders
```

`get` reads the local PTR cache. `explain` and `route` also show the configured resolution policy. None of these commands queues a DNS question or refreshes a stale answer.

| State | Meaning |
|---|---|
| `fresh` | A cached name is inside its fresh TTL. |
| `stale` | The cached name is still usable during the stale window. |
| `negative` | The resolver reported no name or record. |
| `failed` | A resolution error was cached. |
| `skipped` | An internal address has no applicable zone in recursive mode. |
| `pending` | No answer is available and a request is outstanding. |
| `missing` | Nothing usable is cached. |

`fresh_ms` and `evict_ms` are remaining times. `pending: true` can accompany a stale answer. A refresh failure can leave the previous real answer in place.

For a backlog, use `dns pending --json` and pass each `next_cursor` back with `--cursor`. A filtered page can be empty when the scan reaches its examination limit. Continue until `next_cursor` is absent. The pending set is live, so questions may move between pages as the resolver works.

The longest matching zone selects its own forwarders. Without a matching zone, recursive mode uses its recursor before fallback; forward mode uses configured forwarders. Check `queue_dropped`, `queue_length`, upstream failures and cooldowns if stale results persist. Resolver counters are periodic snapshots; `snapshot_age_ms` gives their age.
