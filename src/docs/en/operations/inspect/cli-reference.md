# CLI reference

```text
patrolli inspect [OPTIONS] COMMAND [ACTION] [OBJECT]
```

Use `patrolli inspect --help` or `patrolli inspect lookup --help`. Examples use the executable name `patrolli`; use `/patrolli` in the image. An object selector is a UUID or a unique local name. If a name is ambiguous, use one of the reported UUIDs.

| Group | Actions |
|---|---|
| [Runtime](./runtime) | `status`, `doctor`, `channel list` |
| [Lookup](./lookup-tables) | `list`, `describe`, `get`, `validate`, `stats`, `usage`, `load`, `capacity`, `shards`, `sample`, `scan`, `watch`, `batch` |
| [Prefix lookup](./prefix-lookups) | `partitions`, `partition-stats`, `covering`, `more-specific`, `less-specific`, `compare`, `locate` |
| [Enrichment](./lookup-troubleshooting) | `explain`, `test`, `consumers`, `producers`, `diagnose` |
| [BGP](./bgp) | `summary`, `routers`, `vrfs`, `route`, `paths`, `stats`, `sync`, `retained`, `events`, `families` |
| [DNS](./dns) | `get`, `explain`, `route`, `stats`, `forwarders`, `pending` |
| [Inventory](./inventory) | `cache summary`, `cache consistency`, `host get`, `endpoint get`, `item get`, `item schedule`, `item list`, `listener get`, `listener match` |
| [Processors](./processors) | `processor get`, `processor graph`, `processor route` |
| [Scripting](./scripting) | `completions SHELL` |

## Common options

| Option | Use |
|---|---|
| `--socket PATH` | Override `PATROLLI_INSPECT_SOCKET` and the default `/run/patrolli/inspect.sock`. |
| `--format table\|json\|jsonl\|csv`, `--json` | Human-readable details or structured results. `--json` selects the full response. |
| `--columns a,b` | Select fields, including row columns on a lookup hit. |
| `--filter 'column=value'` | Filter collection rows. Repeat for AND. Operators: `=`, `!=`, `<`, `<=`, `>`, `>=`. Quote shell metacharacters. |
| `--limit N`, `--cursor N` | Page size and continuation offset for collections. |
| `--watch 2s`, `--changes-only` | Repeat client-side; optionally suppress identical results. Use Ctrl+C to stop. |
| `--timeout 6s` | Client exchange timeout. Server limits still apply. |
| `--verbose` | Show extra probe details or unsuccessful listener candidates. |
| `--no-color` | Plain terminal output. |
| `--input FILE` | Local JSON input for batch, simulation or listener matching. Use `-` for stdin. |

See [exit codes and examples](./scripting).
