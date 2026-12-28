---
description: A lookup table gives processors extra information to add to records, such as a country code or an interface name.
---

# Lookup table

A lookup table holds information that a [processor](./processor) can add to a record. For example, a NetFlow record may have an interface number but no name. A processor can look up the number and add the name before sending the record to a sink.

## Lookup table types

- `file` reads rows from a CSV file. Use it for data you maintain separately, such as a list of networks and their country codes.
- `processor` gets its rows from records that Patrolli receives. An `attribute_collect` processor can save interface names from an SNMP walk so another processor can add them to NetFlow records.
- `bgp` gets its routes from a BGP [listener](./listener). Use it to add routing information, such as the origin AS, to flow records.

## How a processor finds a row

An `attribute_lookup` processor takes a value from a record, finds a matching row, and copies the columns you choose back into the record.

Use a `hash` key to match exact values, such as a device and its interface number. Use a `prefix` key to find the network that contains an IP address. If two networks match, the more specific one wins.

## A minimal lookup table

This table matches a source IP address to a country code. Save this sample as `/var/lib/patrolli/lookup/networks.csv` on the Patrolli node:

```csv
network,country_code
192.0.2.0/24,US
```

If you run Patrolli without a backend, add the table to your YAML configuration:

```yaml
lookup_tables:
  - id: 01a08fdb-8761-70a2-999a-cdc856cfc5fa
    name: source-networks
    source:
      type: file
      paths: [/var/lib/patrolli/lookup/networks.csv]
      format:
        type: csv
        has_headers: true
    key:
      type: prefix
      prefix_column: network
```

The `add-geoip` [processor example](./processor#example) uses this table. When it sees `192.0.2.42`, it adds `US` as the source country code.

## File-backed tables in a cluster

Put the CSV at the same path on every node that uses the table. Each node reads its own copy.
