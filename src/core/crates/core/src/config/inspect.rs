// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use anyhow::{Result, ensure};
use serde::{Deserialize, Serialize};
use std::{path::PathBuf, time::Duration};

pub const SOCKET: &str = "/run/patrolli/inspect.sock";

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Inspect {
    pub socket: PathBuf,
    pub group: Option<u32>,
    pub max_connections: usize,
    pub max_concurrent_scans: usize,
    #[serde(with = "crate::common::serde::duration_millis")]
    pub request_timeout: Duration,
    pub max_request_bytes: usize,
    pub max_response_bytes: usize,
    pub max_rows: usize,
    pub max_batch_queries: usize,
    pub scan: Scan,
    pub bgp: Bgp,
    pub audit: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Scan {
    pub enabled: bool,
    pub max_examined_rows: usize,
    #[serde(with = "crate::common::serde::duration_millis")]
    pub max_duration: Duration,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Bgp {
    pub recent_events: usize,
}

impl Default for Inspect {
    fn default() -> Self {
        Self {
            socket: SOCKET.into(),
            group: None,
            max_connections: 8,
            max_concurrent_scans: 1,
            request_timeout: Duration::from_secs(5),
            max_request_bytes: 65536,
            max_response_bytes: 4 << 20,
            max_rows: 1000,
            max_batch_queries: 100,
            scan: Scan::default(),
            bgp: Bgp::default(),
            audit: true,
        }
    }
}
impl Default for Scan {
    fn default() -> Self {
        Self {
            enabled: true,
            max_examined_rows: 10_000,
            max_duration: Duration::from_millis(500),
        }
    }
}
impl Default for Bgp {
    fn default() -> Self {
        Self { recent_events: 256 }
    }
}
impl Inspect {
    pub fn validate(&self) -> Result<()> {
        ensure!(
            self.socket.is_absolute()
                && self.socket.file_name().is_some()
                && self.socket.as_os_str().len() < 104,
            "global.inspect.socket must be an absolute Unix socket path shorter than 104 bytes"
        );
        ensure!(self.group != Some(u32::MAX), "invalid global.inspect.group");
        ensure!(
            (1..=128).contains(&self.max_connections)
                && (1..=self.max_connections).contains(&self.max_concurrent_scans),
            "invalid global.inspect concurrency limits"
        );
        ensure!(
            (256..=1 << 20).contains(&self.max_request_bytes)
                && (512..=16 << 20).contains(&self.max_response_bytes),
            "invalid global.inspect message sizes"
        );
        ensure!(
            (1..=10_000).contains(&self.max_rows)
                && (1..=1000).contains(&self.max_batch_queries)
                && (1..=1_000_000).contains(&self.scan.max_examined_rows)
                && self.bgp.recent_events <= 10_000,
            "invalid global.inspect row limits"
        );
        ensure!(
            !self.request_timeout.is_zero()
                && self.request_timeout <= Duration::from_secs(60)
                && !self.scan.max_duration.is_zero()
                && self.scan.max_duration <= Duration::from_secs(60),
            "invalid global.inspect timeouts"
        );
        Ok(())
    }
}
