# Prefix matching

An IP probe returns the narrowest containing prefix, just like `attribute_lookup`. A CIDR probe requires that exact network. For example, if only `10.0.0.0/8` exists:

```sh
patrolli inspect lookup get geo --point 10.2.3.4
# HIT, matched_prefix: 10.0.0.0/8
patrolli inspect lookup get geo --prefix 10.2.3.0/24
# MISS, reason: NO_PREFIX
```

IPv4 and IPv6 are separate families. IPv4-mapped IPv6 addresses are normalized as IPv4. A partitioned index requires all partition keys for a single probe.

## Which prefix supplied this ASN?

```sh
patrolli inspect lookup covering routes --key router=192.0.2.1 \
  --key vrf=global --point 203.0.113.9
patrolli inspect lookup less-specific routes --key router=192.0.2.1 \
  --key vrf=global --prefix 203.0.113.0/24
patrolli inspect lookup more-specific routes --key router=192.0.2.1 \
  --key vrf=global --prefix 203.0.0.0/16 --limit 10
```

`covering` returns matches most-specific first. `less-specific` and `more-specific` exclude the supplied network. Check for a default route if a probe succeeds with unexpected values.

For wide rows, select only the columns you need with `--columns`. A page can end before `--limit` when it reaches the response byte limit. Resume with the `next_cursor` from `--json`. If a single projected row cannot fit, the command returns exit code 7.

## Which partition contains the address?

```sh
patrolli inspect lookup partitions routes
patrolli inspect lookup partition-stats routes
patrolli inspect lookup locate routes --point 203.0.113.9
patrolli inspect lookup compare routes --point 203.0.113.9
```

`partitions` lists the stored key tuples. `partition-stats` adds IPv4 and IPv6 prefix counts. `locate` returns matches across partitions; `compare` also shows misses. With BGP, use `--router` or `--vrf` to narrow these results.

For these commands and `bgp vrfs`, the cursor counts partitions examined, including those skipped by a filter. An empty page can still have a `next_cursor`. Pass it back with `--cursor` and the same filters until `next_cursor` is absent.
