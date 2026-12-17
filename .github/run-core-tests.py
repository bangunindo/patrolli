# SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
#
# SPDX-License-Identifier: AGPL-3.0-only

"""Shard and run Cargo's test binaries concurrently, preserving libtest fixtures."""

import json
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

# Start the heaviest suites first (longest processing time first) so slow
# binaries overlap from t=0 instead of creating tail latency at the end.
HEAVY_ORDER = {
    # e2e shard (longest first; pair daemon-heavy cluster_forwarder_e2e with
    # container-bound kafka_sink_e2e rather than config_propagation_e2e)
    "cluster_forwarder_e2e": 0,
    "kafka_sink_e2e": 1,
    "config_propagation_e2e": 2,
    "bgp_interop_e2e": 3,
    "shutdown_e2e": 4,
    "otel_e2e_test": 5,
    "clickhouse_insert_e2e": 6,
    # unit shard (longest first)
    "cluster_node_lock_test": 0,
    "api_item_stats_ws_test": 1,
    "api_pipelines_test": 2,
    "cluster_config_watcher": 3,
}


def is_e2e(target_name: str) -> bool:
    return "_e2e" in target_name or target_name == "local_config_reload"


def list_args(shard: str) -> None:
    meta = json.loads(
        subprocess.check_output(
            ["cargo", "metadata", "--no-deps", "--format-version=1"],
            text=True,
        )
    )
    integration_tests = sorted(
        t["name"]
        for pkg in meta["packages"]
        for t in pkg["targets"]
        if "test" in t["kind"]
    )
    if shard == "e2e":
        selected = [name for name in integration_tests if is_e2e(name)]
        args = ["--workspace"]
    elif shard == "unit":
        selected = [name for name in integration_tests if not is_e2e(name)]
        args = ["--workspace", "--lib", "--bins"]
    else:
        sys.exit(f"Unknown shard: {shard!r} (expected 'unit' or 'e2e')")

    for name in selected:
        args.extend(["--test", name])
    for arg in args:
        print(arg)


def run_binary(
    artifact: dict, test_threads: int | None = None
) -> subprocess.CompletedProcess:
    cmd = [artifact["executable"]]
    if test_threads is not None:
        cmd.append(f"--test-threads={test_threads}")
    # Cargo runs each harness from its package root, not the workspace root.
    return subprocess.run(
        cmd,
        cwd=Path(artifact["manifest_path"]).parent,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
    )


def run_shard(shard: str) -> None:
    if shard not in ("unit", "e2e"):
        sys.exit(f"Unknown shard: {shard!r} (expected 'unit' or 'e2e')")

    # --bins also builds the actual daemon binaries. Only execute test harnesses
    # that participate in a normal `cargo test`.
    tests = [
        a
        for a in map(json.loads, sys.stdin)
        if a["reason"] == "compiler-artifact"
        and a["profile"]["test"]
        and a["target"]["test"]
        and a["executable"]
    ]
    if not tests:
        sys.exit("Cargo reported no test binaries")

    tests.sort(key=lambda a: (HEAVY_ORDER.get(a["target"]["name"], 99), a["target"]["name"]))

    # Ports are coordinated via a cross-process lock file outside the OS
    # ephemeral range. E2E binaries each spawn multiple patrolli daemons or
    # testcontainers, so cap them to 2 binaries x 2 libtest threads (4
    # concurrent test functions on a 4-vCPU runner) to avoid starving node
    # heartbeats and shutdown drains.
    max_workers = 2 if shard == "e2e" else 3
    test_threads = 2 if shard == "e2e" else None
    failed = False
    with ThreadPoolExecutor(max_workers=max_workers) as pool:
        futures = [pool.submit(run_binary, test, test_threads) for test in tests]
        for future in as_completed(futures):
            result = future.result()
            print(f"::group::{result.args[0]}", flush=True)
            sys.stdout.buffer.write(result.stdout)
            print("::endgroup::", flush=True)
            if result.returncode:
                print(f"::error::{result.args[0]} exited with {result.returncode}")
                failed = True
    sys.exit(failed)


def main() -> None:
    if len(sys.argv) != 3:
        sys.exit("Usage: run-core-tests.py <list-args|run> <unit|e2e>")
    cmd, shard = sys.argv[1], sys.argv[2]
    if cmd == "list-args":
        list_args(shard)
    elif cmd == "run":
        run_shard(shard)
    else:
        sys.exit(f"Unknown command: {cmd!r}")


if __name__ == "__main__":
    main()
