# Runtime inspector: design and deferred commands

The first release answers three questions on one node: is this the right
process, is its pipeline backed up, and what would its lookup table return?
See the [operator guide](../../../docs/en/operations/inspect/index.md) for the
supported CLI. The remaining commands below are design notes for future PRs.

The [original prototype](https://github.com/bangunindo/patrolli/commit/dd3185a1fdb982712542c92928301b62d5daf25e)
included all 57 commands. To recover an example, handler or test from that
commit, run these from `src/core`:

```sh
git ls-tree -r --name-only dd3185a -- crates/inspect ../docs/en/operations/inspect
git show dd3185a:src/core/crates/inspect/src/handlers/lookup.rs
git show dd3185a:src/docs/en/operations/inspect/bgp.md
git show dd3185a:src/core/crates/app/tests/inspect.rs
```

## Current design

- `patrolli inspect` branches before daemon initialization. The client sends one
  versioned newline-delimited JSON request per Unix connection. See
  [protocol.rs](../../crates/inspect/src/protocol.rs) for the six commands:
  `status`, `cache summary`, `channel list`, `lookup list`, `lookup describe`
  and `lookup get`. `--socket`, `--timeout` and `--json` are global. Only
  `lookup get` takes `--key`, `--point` and `--prefix`.
- [server.rs](../../crates/inspect/src/server.rs) owns socket lifecycle, peer
  credentials, request deadlines, connection and frame limits, and audit
  events. A blocking reader keeps its connection permit until it stops, even
  if the client times out. Audit labels are fixed; never include probe values.
- [Dispatch](../../crates/inspect/src/handlers/mod.rs) allows process status
  and channel snapshots on standby. Backend cache reads require a fully loaded
  active epoch both before and after execution. Discard even misses if the
  epoch changed. Reads stay local; there is no cluster fan-out.
- Use `Table::read()` for a probe. Parse keys against that same read's schema.
  A hash lookup requires all key columns; a prefix lookup requires all
  partition columns plus an IP (longest match) or CIDR (exact). Preserve typed
  cells, distinguish nulls from misses, and account for interned strings before
  expanding a row. Never charge inspection to processor counters.

## Deferred command map

Each entry follows `patrolli inspect`. Add a group only when its diagnostic
question comes up. Prefer an existing `lookup describe --json` field when it
already answers the question.

| Question | Proposed commands |
| --- | --- |
| Why did a table stop loading or accepting rows? | `lookup stats`, `lookup usage`, `lookup load`, `lookup capacity`, `lookup shards` |
| Are the probe inputs valid? Which rule used this table? | `lookup validate`, `lookup explain`, `lookup consumers`, `lookup producers`, `lookup diagnose`, `lookup test` |
| What else is stored, and how does it change? | `lookup sample`, `lookup scan`, `lookup batch`, `lookup watch` |
| Which network or partition wins? | `lookup partitions`, `lookup partition-stats`, `lookup covering`, `lookup less-specific`, `lookup more-specific`, `lookup compare`, `lookup locate` |
| Is a BGP/BMP feed current? | `bgp summary`, `bgp routers`, `bgp vrfs`, `bgp stats`, `bgp sync`, `bgp retained`, `bgp events`, `bgp families` |
| Which BGP path supplies the result? | `bgp route`, `bgp paths` |
| Why is a PTR answer missing or stale? | `dns get`, `dns explain`, `dns route`, `dns stats`, `dns forwarders`, `dns pending` |
| Is inventory consistent? When will a check run? | `cache consistency`, `host get`, `endpoint get`, `item get`, `item list`, `item schedule` |
| Which item and processors would receive a record? | `listener get`, `listener match`, `processor get`, `processor graph`, `processor route` |
| What needs attention on this node? | `doctor` |
| How can a shell discover commands? | `completions SHELL` |

## Implementation notes for later PRs

**Table diagnostics.** `validate` parses without reading a row. `explain`
adds the method, generation and parsed keys; distinguish an absent partition
from a known partition with no matching network. `usage` reflects measured
activity while `consumers` and `producers` follow configured bindings.
`diagnose` can combine load errors, rejected writes, missing sources and
invalid bindings. Read shard counts with a deadline.

**Browsing and prefixes.** Share bounded iteration across collections before
adding `scan`. Count examined entries, including filtered-out entries, in the
cursor. Stop on row, encoded byte, examination or time limits. A filtered page
may be empty with `next_cursor`; fail with code 7 if the cursor cannot advance.
Copy row handles under short mutable read locks and format after release.
Offsets are best effort across writes. Walk index entries rather than
deduplicated rows. `covering` walks most-specific first; `less-specific` and
`more-specific` exclude the supplied network. `locate` returns hits across
partitions, `compare` includes misses.

**BGP.** Start with existing listener snapshots. Select a table with `--routes`,
a peer with `--router` and a partition with `--vrf` (default `global`).
Reuse lookup matching for `route`. For ADD-PATH, mark the visible path among
live alternatives. Separate disconnected retained data from confirmed routes
after a refresh. Track negotiated families, UPDATEs and End-of-RIB per session;
reset dump progress on refresh. Keep event history bounded and opt-in. The
prototype touched `crates/listener/src/bgp/` and `bgp_listener_e2e.rs`.

**DNS and inventory.** A PTR read must not queue work or refresh a stale
answer. Preserve fresh, stale, negative, failed, skipped, pending and missing
states. Explain the longest matching zone without exposing credentials.
Resolve inventory by UUID or unique local name. Avoid holding multiple cache
locks; bound name searches. If needed, index items by `(name, UUID)` only
while inspection is enabled and test scheduler requeues and reloads.

**Matching and simulation.** `listener match` and `lookup test` share a
synthetic Arrow record built from `--attr` or typed `resource`, `scope` and
`record` JSON. Honor preassigned item IDs and first-match selection. Report
planned forwarding, per-rule decisions and outputs without delivering data,
writing tables or recording usage. `processor route` shows reachable edges
in the compiled DAG; filters still decide actual delivery. See the prototype's
`handlers/inventory.rs`, listener annotation and processor `attribute_lookup`.

**Health checks.** Build `doctor` from individual checks once they exist.
Combine reference consistency, lookup health, BGP availability, channel
pressure and DNS backlog. Use `pass`, `warn`, `fail` and `unknown`; a standby
or exhausted budget means unknown. Exit 8 on a failed check.

**Client and resource limits.** Keep formatting and repetition client-side.
The prototype offered `--format table|json|jsonl|csv`, `--no-color`, `--verbose`,
`--watch`, `--changes-only` (ignore countdowns, preserve row fields), and
local shell completions. `--input FILE` or `-` accepted JSON/JSONL for
simulation and batches; bound input time and bytes. Return a result code per
batch probe. Filter before projecting `--columns`, then page with `--limit`
and `--cursor`. The prototype used one concurrent scan, 1,000 returned rows,
10,000 examined rows, 500 ms total scan time, 5 ms mutable lock windows,
100 batch probes and 256 recent BGP events. These are reference values, not
current YAML settings.
