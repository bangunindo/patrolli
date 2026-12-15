// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

//! A `patrolli` daemon run from the binary cargo builds for the integration tests,
//! for the end-to-end tests. No image to build: the process is the working tree.

#![allow(dead_code)]

use parking_lot::Mutex;
use std::io::{BufRead, BufReader, Read};
use std::net::{SocketAddr, UdpSocket};
use std::process::{Child, Command, Stdio};
use std::sync::Arc;
use std::time::Duration;

/// How long [`Patrolli::stop`] waits for the process to exit after SIGTERM before
/// killing it.
const STOP_LIMIT: Duration = Duration::from_secs(10);

type Lines = Arc<Mutex<Vec<String>>>;

/// One `patrolli --config <dir>/config.yaml` process, with `<dir>` a fresh temp
/// directory that is also its working directory, so `data_dir: ./data` lands
/// there. Every output line is kept for the `*_contains` checks and echoed with
/// a `[name]` prefix; the echo goes through libtest's capture, so it only
/// shows when the test fails (or with `--nocapture`).
pub struct Patrolli {
    name: String,
    child: Child,
    stdout: Lines,
    stderr: Lines,
    _dir: tempfile::TempDir,
}

impl Patrolli {
    pub fn start(name: &str, config_yaml: &str, envs: &[(&str, &str)]) -> Self {
        let dir = tempfile::tempdir().expect("failed to create the patrolli temp dir");
        let path = dir.path().join("config.yaml");
        std::fs::write(&path, config_yaml).expect("failed to write the patrolli config");
        let mut child = Command::new(env!("CARGO_BIN_EXE_patrolli"))
            .arg("--config")
            .arg(&path)
            .current_dir(dir.path())
            .env("PATROLLI_SECRET_KEYS", super::SECRET_KEYS)
            .env("PATROLLI_SECRET_ACTIVE_KEY", super::SECRET_ACTIVE_KEY)
            .env("PATROLLI_TEST_EPHEMERAL_PORTS", "1")
            .envs(envs.iter().copied())
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .expect("failed to spawn patrolli");
        let stdout = read_lines(name, child.stdout.take().unwrap());
        let stderr = read_lines(name, child.stderr.take().unwrap());
        Self {
            name: name.to_string(),
            child,
            stdout,
            stderr,
            _dir: dir,
        }
    }

    pub fn name(&self) -> &str {
        &self.name
    }

    /// Whether any stdout line so far contains `needle` (where the `stdout`
    /// file sink writes).
    pub fn stdout_contains(&self, needle: &str) -> bool {
        self.stdout.lock().iter().any(|l| l.contains(needle))
    }

    /// Every stdout line so far.
    pub fn stdout_lines(&self) -> Vec<String> {
        self.stdout.lock().clone()
    }

    /// Whether any stderr line so far contains `needle` (where the log goes).
    pub fn stderr_contains(&self, needle: &str) -> bool {
        self.stderr.lock().iter().any(|l| l.contains(needle))
    }

    /// How many stderr lines there are so far, for
    /// [`Self::listening_addr_since`] to skip.
    pub fn stderr_len(&self) -> usize {
        self.stderr.lock().len()
    }

    /// The address in `field` of the latest stderr line whose message is
    /// `event` and that holds the `key=value` word `identity` (such as
    /// `listener=otlp`; empty for any): where a server configured with port 0
    /// actually listens.
    pub fn listening_addr(&self, event: &str, identity: &str, field: &str) -> Option<SocketAddr> {
        self.listening_addr_since(0, event, identity, field)
    }

    /// [`Self::listening_addr`] among the stderr lines from `since` on, for a
    /// server started again: it binds a new port.
    pub fn listening_addr_since(
        &self,
        since: usize,
        event: &str,
        identity: &str,
        field: &str,
    ) -> Option<SocketAddr> {
        self.stderr.lock()[since..]
            .iter()
            .rev()
            .find_map(|line| listening_addr_in(line, event, identity, field))
    }

    /// Replace the file as a deployment would, and wait for this signal's
    /// result rather than a matching line from a previous reload.
    pub async fn reload(&self, yaml: &str, expected: &str) {
        let dir = self._dir.path();
        std::fs::write(dir.join("next.yaml"), yaml).unwrap();
        std::fs::rename(dir.join("next.yaml"), dir.join("config.yaml")).unwrap();
        let start = self.stderr.lock().len();
        assert_eq!(
            unsafe { libc::kill(self.child.id() as libc::pid_t, libc::SIGHUP) },
            0
        );
        super::eventually(async || {
            anyhow::ensure!(
                self.stderr.lock()[start..]
                    .iter()
                    .any(|line| line.contains(expected)),
                "waiting for {expected}"
            );
            Ok(())
        })
        .await;
    }

    /// SIGTERM, then wait up to [`STOP_LIMIT`] for the exit before killing it.
    pub async fn stop(&mut self) {
        if self.child.try_wait().ok().flatten().is_some() {
            return;
        }
        unsafe { libc::kill(self.child.id() as libc::pid_t, libc::SIGTERM) };
        let deadline = tokio::time::Instant::now() + STOP_LIMIT;
        while tokio::time::Instant::now() < deadline {
            if self.child.try_wait().ok().flatten().is_some() {
                return;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        println!(
            "[{}] still running {STOP_LIMIT:?} after SIGTERM, killing it",
            self.name
        );
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

impl Drop for Patrolli {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

fn read_lines(name: &str, pipe: impl Read + Send + 'static) -> Lines {
    let lines = Lines::default();
    let sink = lines.clone();
    let name = name.to_string();
    std::thread::spawn(move || {
        for line in BufReader::new(pipe).lines().map_while(Result::ok) {
            println!("[{name}] {line}");
            sink.lock().push(line);
        }
    });
    lines
}

/// [`Patrolli::listening_addr`] for one line of the log, which reads
/// `<time> <LEVEL> <span>{<key>=<value> ...}: <target>: <message> <key>=<value> ...`.
/// The message, `identity` and `field` are compared whole, so `listener=otlp`
/// does not pick the line of `listener=otlp-2`.
fn listening_addr_in(line: &str, event: &str, identity: &str, field: &str) -> Option<SocketAddr> {
    let (_, fields) = line.split_once(&format!(": {event}"))?;
    let mut fields = fields.split(' ').peekable();
    // The message ends at the line's end or at its first `key=value`: any
    // other word means `event` only begins it.
    if fields.next() != Some("") || fields.peek().is_some_and(|f| !f.contains('=')) {
        return None;
    }
    let mut words = line.split(|c: char| c.is_whitespace() || c == '{' || c == '}');
    if !identity.is_empty() && !words.any(|word| word == identity) {
        return None;
    }
    fields.find_map(|f| f.strip_prefix(field)?.strip_prefix('=')?.parse().ok())
}

/// A UDP port nothing is bound to right now. Another process can still take it
/// before the caller binds it.
pub fn free_udp_port() -> u16 {
    UdpSocket::bind("127.0.0.1:0")
        .and_then(|s| s.local_addr())
        .expect("failed to find a free udp port")
        .port()
}
