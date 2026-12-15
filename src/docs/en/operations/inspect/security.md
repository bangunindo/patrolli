# Access and security

Inspection is a local read-only interface. It does not register HTTP routes, open a TCP listener or expose inter-node RPCs. Anyone with access can see potentially sensitive lookup rows, internal addresses, inventory and diagnostic details. Treat permission to run commands in the container as access to this data.

The default socket mode is `0600`. A configured numeric `group` changes it to `0660`. The server checks OS peer credentials: the owner, root or a client with the configured **effective primary GID** can query it. Supplementary group membership alone is insufficient.

Use a daemon-owned directory with no group or world write permissions. The daemon can create the final directory under an existing writable parent. A group also needs directory traversal permission. Symlinked directories and unrelated files at the socket path are rejected. Startup fails if a requested socket cannot be secured.

The daemon holds an exclusive lock on a sibling file (by default `inspect.sock.lock`) while it owns the socket. The file stays in place after shutdown; the operating system releases the lock when the daemon exits. Leave the file in place so concurrent starts coordinate recovery of a stale socket.

The inspection client does not need the backend JWT secret, secret keys or database password. Configuration views select operational fields rather than dumping credential-bearing structs. Raw lookup values and simulation outputs are data, not redacted configuration. Review output before sharing it. Use `--input -` for sensitive query data to avoid putting it in command arguments.

`patrolli::inspect::audit` records operation, UID, GID, outcome code and elapsed time at `info`. Query keys, input records and returned values are excluded. Repeated requests are exempt from throttling in both log output and export. The configured logging level and destination determine where these events appear.

See also [Handling Sensitive Data](/getting-started/usage/handling-sensitive-data).
