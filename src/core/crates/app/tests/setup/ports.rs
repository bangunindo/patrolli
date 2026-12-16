// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

//! Cross-process test port allocator backed by a locked cursor file.
//!
//! Binding port `0` draws from the OS ephemeral range (`32768..=60999` on
//! Linux, `49152..=65535` on macOS). Closing that socket and handing the port
//! to a child daemon races with outbound client connections, Docker port
//! mappings, and parallel tests drawing from the same OS range.
//!
//! Instead, this allocator hands out ports monotonically from `10000..=32767`
//! (below both Linux and macOS ephemeral ranges and above well-known service
//! ports), coordinating across threads and separate test binaries via an
//! exclusive OS file lock on a shared cursor file.

#![allow(dead_code)]

use std::fs::OpenOptions;
use std::io::{self, Read, Seek, SeekFrom, Write};
use std::net::{Ipv4Addr, TcpListener, UdpSocket};
use std::path::PathBuf;
use std::sync::Mutex;

/// First port in the reserved test range (above well-known/dev service ports).
const PORT_RANGE_START: u16 = 10_000;
/// Last port in the reserved test range (below Linux's default `32768..=60999`
/// and macOS's `49152..=65535` ephemeral ranges).
const PORT_RANGE_END: u16 = 32_767;
const PORT_COUNT: u32 = (PORT_RANGE_END - PORT_RANGE_START) as u32 + 1;

/// Serializes threads inside one process before acquiring the OS file lock.
static IN_PROCESS_LOCK: Mutex<()> = Mutex::new(());

/// Allocate an unused TCP port from the cross-process test range.
pub fn free_tcp_port() -> u16 {
    allocate_port(is_tcp_free).expect("failed to allocate a free tcp port")
}

/// Allocate an unused UDP port from the cross-process test range.
pub fn free_udp_port() -> u16 {
    allocate_port(is_udp_free).expect("failed to allocate a free udp port")
}

fn lock_file_path() -> PathBuf {
    match std::env::var_os("PATROLLI_TEST_PORT_FILE") {
        Some(path) if !path.is_empty() => PathBuf::from(path),
        _ => std::env::temp_dir().join("patrolli-test-ports.lock"),
    }
}

fn is_tcp_free(port: u16) -> bool {
    TcpListener::bind((Ipv4Addr::UNSPECIFIED, port)).is_ok()
        && TcpListener::bind((Ipv4Addr::LOCALHOST, port)).is_ok()
}

fn is_udp_free(port: u16) -> bool {
    UdpSocket::bind((Ipv4Addr::UNSPECIFIED, port)).is_ok()
        && UdpSocket::bind((Ipv4Addr::LOCALHOST, port)).is_ok()
}

fn allocate_port(probe: fn(u16) -> bool) -> io::Result<u16> {
    let _guard = IN_PROCESS_LOCK
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());

    let path = lock_file_path();
    let mut file = OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(&path)?;

    // Exclusive advisory lock shared across all test binaries and processes.
    // Released automatically when `file` is dropped.
    file.lock()?;

    let mut content = String::new();
    file.seek(SeekFrom::Start(0))?;
    file.read_to_string(&mut content)?;

    let start = content
        .trim()
        .parse::<u16>()
        .ok()
        .filter(|&port| (PORT_RANGE_START..=PORT_RANGE_END).contains(&port))
        .unwrap_or(PORT_RANGE_START);

    let base = (start - PORT_RANGE_START) as u32;
    for offset in 0..PORT_COUNT {
        let port = PORT_RANGE_START + ((base + offset) % PORT_COUNT) as u16;
        if probe(port) {
            let next = if port == PORT_RANGE_END {
                PORT_RANGE_START
            } else {
                port + 1
            };
            file.seek(SeekFrom::Start(0))?;
            file.set_len(0)?;
            writeln!(file, "{next}")?;
            file.flush()?;
            return Ok(port);
        }
    }

    Err(io::Error::new(
        io::ErrorKind::AddrInUse,
        format!("no free port in {PORT_RANGE_START}..={PORT_RANGE_END}"),
    ))
}
