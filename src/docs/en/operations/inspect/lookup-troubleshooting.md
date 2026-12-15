# Troubleshoot enrichment

Check the stored row first, then the configured rule. This separates a missing route from a missing or incorrectly typed attribute.

```sh
patrolli inspect lookup diagnose routes
patrolli inspect lookup producers routes
patrolli inspect lookup consumers routes
patrolli inspect lookup explain routes --key router=192.0.2.1 \
  --key vrf=global --point 203.0.113.9
```

`diagnose` checks health, capacity, counters, binding validity and configured producers and consumers. A consumer can be configured without having performed a lookup. Compare `lookup usage routes` for actual activity.

`explain` shows parsed key values, schema, method and the resulting match. `PARTITION_NOT_FOUND` means the router/VRF combination had no entries. `NO_PREFIX` means no matching prefix was found. `INVALID_KEY` indicates a missing, extra or mistyped key.

## Test the configured processor

Pass the **processor** name or UUID, not the table name. Supply the attributes that reach that processor, including any values produced by upstream steps.

```sh
patrolli inspect lookup test enrich-bgp \
  --attr source.address=192.0.2.1 \
  --attr nf.data.destinationIPv4Address=203.0.113.9
```

`--attr` supplies strings. For typed values and attributes on different tables, use JSON:

```sh
patrolli inspect lookup test enrich-bgp --input - <<'JSON'
{
  "resource": {"service.name":"edge"},
  "scope": {"collector":"west"},
  "record": {
    "source.address":"192.0.2.1",
    "nf.data.destinationIPv4Address":"203.0.113.9",
    "ifindex":42
  }
}
JSON
```

The client sends the data to the local daemon, which builds one synthetic Arrow log record. The result contains per-rule decisions and the resulting OTLP JSON. It runs only the selected `attribute_lookup`, with no delivery or ingestion accounting.

Check the rule's condition, input fallback order, selected key and cast. A failed regex extraction or conversion can make a present source unusable. A `HIT` with `null_outputs` leaves those destinations alone. With `overwrite: false`, compare existing destination attributes against the simulation output.
