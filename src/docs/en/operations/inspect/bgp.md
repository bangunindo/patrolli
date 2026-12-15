# BGP and BMP

Start with the listener and its table:

```sh
patrolli inspect bgp summary
patrolli inspect bgp routers
patrolli inspect bgp vrfs --router 192.0.2.1
patrolli inspect bgp stats
```

`summary` associates a listener with its route table and capacity. `routers` distinguishes live sessions from disconnected routers. `vrfs` counts stored prefixes in each family. If there is more than one table, select one with `--routes NAME_OR_UUID`.

`routers` and `retained` share one examination budget across routers and their VRFs. If you get exit code 7, narrow the query with `--router`. The optional `routes` count is omitted when the remaining budget cannot cover all partitions.

## Is the table empty?

Check `connected`, `routes_announced`, `routes_rejected`, `vrf_filtered`, `without_peer_up` and `adj_rib_messages`. The BMP listener uses Loc-RIB for enrichment. A live connection carrying only other views can deliver messages without populating the table.

```sh
patrolli inspect bgp events --router 192.0.2.1
patrolli inspect bgp families --router 192.0.2.1
patrolli inspect bgp sync --router 192.0.2.1
```

`events` is the recent session and peer history, newest first, for this collector's lifetime. `families` and `sync` show the families advertised, UPDATEs observed, ADD-PATH state and End-of-RIB markers for the current session. An absent End-of-RIB alone does not prove a broken feed.

When a table replacement triggers a route refresh, the session keeps its negotiated capabilities. The UPDATE and End-of-RIB indicators reset and track the new dump.

## Is the expected route selected?

```sh
patrolli inspect bgp route 203.0.113.9 --router 192.0.2.1 --vrf global
patrolli inspect bgp route 203.0.113.0/24 --router 192.0.2.1
patrolli inspect bgp paths 203.0.113.0/24 --router 192.0.2.1
```

`--router` is the BMP router or passive BGP peer, **not** the next hop. The VRF defaults to `global`. Route distinguishers use `ASN:n` or `IP:n`. The address selects a longest-prefix match; the CIDR selects an exact stored prefix.

For example, the following fields identify the route used for enrichment:

```json
{
  "result": "HIT",
  "matched_prefix": "203.0.113.0/24",
  "row": {"origin_as": 64510, "as_path": "64501 64510", "next_hop": "192.0.2.9"}
}
```

`paths` marks the visible row with `shown: true`. With ADD-PATH the lowest live path ID is shown. Alternatives belong to the current session; they are not a history of withdrawn paths. A null origin can be valid, for example when the final AS set has several members.

## Why is an old route still visible?

```sh
patrolli inspect bgp retained
patrolli inspect bgp route 203.0.113.9 --router 192.0.2.1 --verbose
```

After disconnect, the `keep` policy can retain a router's routes. `keep_left_ms` is the pending cleanup deadline; it can also be armed during resynchronization. `confirmed` indicates whether the selected row was refreshed in the current session. An explicit withdrawal can reveal another ADD-PATH route or a less-specific covering route. Check the exact prefix and [covering prefixes](./prefix-lookups) separately.
