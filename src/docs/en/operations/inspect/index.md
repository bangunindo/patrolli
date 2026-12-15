# Inspect a running node

Use `patrolli inspect` to see what a running process can actually look up. The CLI reads the node's live caches through a local Unix socket. This works with both YAML and PostgreSQL configuration.

Add this setting under the existing `global` section and restart the daemon once:

```yaml
global:
  inspect: {}
```

Run the client **inside the container**. For example, to check whether destination `203.0.113.9` can be enriched:

```sh
docker exec patrolli /patrolli inspect status
docker exec patrolli /patrolli inspect lookup list
docker exec patrolli /patrolli inspect lookup locate routes --point 203.0.113.9
docker exec patrolli /patrolli inspect bgp route 203.0.113.9 --router 192.0.2.1
```

Replace `patrolli`, `routes` and the addresses with your container, table and router. A `HIT` shows the actual stored prefix and fields. Check `matched_prefix`: even a default route is a hit. A `MISS` on one router doesn't imply that every router lacks the route.

If the route exists but the record still has no ASN, [test the enrichment rule](./lookup-troubleshooting). For a general check, run `patrolli inspect doctor`.

In backend mode, run the query on the **node processing the record**. A standby reports its role and `CACHE_INACTIVE` for cache requests. Inspection never asks the leader or other nodes for data.

See [container setup](./docker-kubernetes), [configuration](./configuration), [access controls](./security) and [command reference](./cli-reference).
