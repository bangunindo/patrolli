# Processor graph

```sh
patrolli inspect processor graph
patrolli inspect processor get enrich-bgp
patrolli inspect processor route enrich-bgp
```

`graph` lists configured processors and sinks once per UUID. `inputs` identifies configured predecessors and `next` lists live downstream edges. Several branches can reach the same node. A sink has no outgoing edges.

`get` shows the processor kind, connected IDs, lookup table references and per-node execution counters when available. `route` restricts the graph to the selected processor and reachable downstream nodes.

To trace a record, start with [listener matching](./inventory), then query `processor route` for each selected processor. Reachability describes possible destinations. Per-record filters can still prevent delivery. For enrichment, [simulate the rule](./lookup-troubleshooting) using the actual incoming attributes.
