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
    #[serde(with = "crate::common::serde::duration_millis")]
    pub request_timeout: Duration,
    pub max_request_bytes: usize,
    pub max_response_bytes: usize,
    pub audit: bool,
}

impl Default for Inspect {
    fn default() -> Self {
        Self {
            socket: SOCKET.into(),
            group: None,
            max_connections: 8,
            request_timeout: Duration::from_secs(5),
            max_request_bytes: 65536,
            max_response_bytes: 4 << 20,
            audit: true,
        }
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
            (1..=128).contains(&self.max_connections),
            "invalid global.inspect.max_connections"
        );
        ensure!(
            (256..=1 << 20).contains(&self.max_request_bytes)
                && (512..=16 << 20).contains(&self.max_response_bytes),
            "invalid global.inspect message sizes"
        );
        ensure!(
            !self.request_timeout.is_zero() && self.request_timeout <= Duration::from_secs(60),
            "invalid global.inspect.request_timeout"
        );
        Ok(())
    }
}
