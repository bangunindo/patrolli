// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use crate::{handlers, protocol::*};
use anyhow::{Context as _, Result, ensure};
use patrolli::{
    cache,
    config::{global::Global, inspect::Inspect},
};
use patrolli_cluster::NodeState;
use std::{
    fs,
    io::{ErrorKind, Write},
    os::unix::fs::{DirBuilderExt, FileTypeExt, MetadataExt, PermissionsExt, chown},
    path::PathBuf,
    sync::Arc,
    time::Instant,
};
use tokio::{
    io::AsyncWriteExt,
    net::{UnixListener, UnixStream},
    sync::Semaphore,
    task::{JoinHandle, JoinSet},
    time::timeout,
};
use tokio_util::sync::CancellationToken;

pub const AUDIT_TARGET: &str = "patrolli::inspect::audit";

struct Socket {
    path: PathBuf,
    dev: u64,
    ino: u64,
    _lock: fs::File,
}
impl Drop for Socket {
    fn drop(&mut self) {
        if let Ok(m) = self.path.symlink_metadata()
            && m.dev() == self.dev
            && m.ino() == self.ino
        {
            let _ = fs::remove_file(&self.path);
        }
    }
}

fn bind(cfg: &Inspect) -> Result<(UnixListener, Socket)> {
    let path = &cfg.socket;
    let uid = rustix::process::geteuid().as_raw();
    let parent = path.parent().context("missing socket parent")?;
    if !parent.try_exists()? {
        fs::DirBuilder::new().mode(0o700).create(parent)?;
        if let Some(group) = cfg.group {
            chown(parent, None, Some(group))?;
            fs::set_permissions(parent, fs::Permissions::from_mode(0o750))?;
        }
    }
    let m = parent.symlink_metadata()?;
    ensure!(
        m.is_dir() && m.uid() == uid && m.mode() & 0o022 == 0 && parent.canonicalize()? == parent,
        "inspection directory must be owned by daemon, not symlinked or writable by others"
    );
    // Serialize the probe, unlink and bind, through cleanup on drop. Leave
    // the lock file in place so contenders always lock the same inode.
    use rustix::fs::{Mode, OFlags};
    let lock = fs::File::from(rustix::fs::open(
        path.with_added_extension("lock"),
        OFlags::RDWR | OFlags::CREATE | OFlags::NOFOLLOW | OFlags::CLOEXEC | OFlags::NONBLOCK,
        Mode::RUSR | Mode::WUSR,
    )?);
    let meta = lock.metadata()?;
    ensure!(
        meta.is_file() && meta.uid() == uid,
        "invalid inspection lock file"
    );
    lock.try_lock().context("lock inspection socket")?;
    if let Ok(m) = path.symlink_metadata() {
        ensure!(
            m.file_type().is_socket() && m.uid() == uid,
            "refusing to replace unrelated socket path"
        );
        let probe = rustix::net::socket_with(
            rustix::net::AddressFamily::UNIX,
            rustix::net::SocketType::STREAM,
            rustix::net::SocketFlags::NONBLOCK,
            None,
        )?;
        // Use a nonblocking probe: a full backlog must not stall daemon startup.
        let fd = rustix::net::SocketAddrUnix::new(path)?;
        ensure!(
            rustix::net::connect(&probe, &fd) == Err(rustix::io::Errno::CONNREFUSED),
            "inspection socket in use"
        );
        fs::remove_file(path)?;
    }
    let listener = UnixListener::bind(path)?;
    let m = path.symlink_metadata()?;
    let guard = Socket {
        path: path.clone(),
        dev: m.dev(),
        ino: m.ino(),
        _lock: lock,
    };
    if cfg.group.is_some() {
        chown(path, None, cfg.group)?
    }
    fs::set_permissions(
        path,
        fs::Permissions::from_mode(if cfg.group.is_some() { 0o660 } else { 0o600 }),
    )?;
    Ok((listener, guard))
}

pub fn start(
    global: &Global,
    role: Option<Arc<NodeState>>,
    stop: CancellationToken,
) -> Result<Option<JoinHandle<()>>> {
    let Some(cfg) = global.inspect.clone() else {
        return Ok(None);
    };
    cfg.validate()?;
    let (listener, guard) = bind(&cfg).context("bind inspection socket")?;
    patrolli_listener::bgp::inspect::enable(cfg.bgp.recent_events);
    let slots = Arc::new(Semaphore::new(cfg.max_connections));
    let scans = Arc::new(Semaphore::new(cfg.max_concurrent_scans));
    let cache = cache::get_cache();
    cache.item.write().enable_name_index();
    let ctx = Arc::new(handlers::Context {
        cfg,
        cache,
        role,
        dns: global.dns.clone(),
    });
    Ok(Some(tokio::spawn(async move {
        let _guard = guard;
        let mut tasks = JoinSet::new();
        loop {
            tokio::select! {
                biased;
                _ = stop.cancelled() => break,
                Some(_) = tasks.join_next() => {},
                Ok(permit) = slots.clone().acquire_owned() => {
                    let stream = tokio::select! {
                        _ = stop.cancelled() => break,
                        s = listener.accept() => match s {
                            Ok((s,_)) => s,
                            Err(e) => {
                                tracing::warn!(error = %e, "inspection accept failed");
                                tokio::time::sleep(std::time::Duration::from_millis(100)).await;
                                continue
                            }
                        }
                    };
                    let ctx = ctx.clone();
                    let scans = scans.clone();
                    tasks.spawn(async move {
                        let _ = serve(ctx, stream, scans, permit).await;
                    });
                }
            }
        }
        tasks.shutdown().await;
    })))
}

async fn serve(
    ctx: Arc<handlers::Context>,
    mut stream: UnixStream,
    scans: Arc<Semaphore>,
    permit: tokio::sync::OwnedSemaphorePermit,
) -> Result<()> {
    let peer = stream.peer_cred()?;
    let permit = Arc::new(permit);
    let uid = peer.uid();
    let start = Instant::now();
    let cfg = &ctx.cfg;
    let mut label = "invalid".to_owned();
    let process = async {
        let reply = if uid != 0
            && uid != rustix::process::geteuid().as_raw()
            && cfg.group != Some(peer.gid())
        {
            Response::error(5, "permission denied")
        } else {
            match frame(&mut stream, cfg.max_request_bytes)
                .await
                .and_then(|bytes| Ok(serde_json::from_slice::<Request>(&bytes)?))
            {
                Err(_) => Response::error(2, "invalid or oversized request"),
                Ok(r) if r.version != VERSION => Response::error(9, "unsupported protocol version"),
                Ok(r) => {
                    let command = serde_json::to_value(&r.command)?;
                    if let Some((name, args)) = command.as_object().and_then(|o| o.iter().next()) {
                        label = format!("{} {}", name, args["action"].as_str().unwrap_or_default());
                    } else if let Some(name) = command.as_str() {
                        label = name.to_owned()
                    }
                    let ctx = ctx.clone();
                    let permit = permit.clone();
                    tokio::task::spawn_blocking(move || {
                        // Keep permits until work actually stops, even if the client times out.
                        let _slot = permit;
                        let _scan = if needs_scan_permit(&r.command) {
                            match scans.try_acquire_owned() {
                                Ok(p) => Some(p),
                                Err(_) => return Response::error(7, "scan busy"),
                            }
                        } else {
                            None
                        };
                        handlers::dispatch(&ctx, r, start).unwrap_or_else(|e| Response::error(2, e))
                    })
                    .await?
                }
            }
        };
        Ok::<_, anyhow::Error>(reply)
    };
    let reply = match timeout(cfg.request_timeout, process).await {
        Ok(result) => result?,
        Err(_) => Response::error(7, "inspection timed out"),
    };
    let mut bytes = Vec::new();
    let mut writer = Limited(&mut bytes, cfg.max_response_bytes);
    let mut code = reply.code;
    if serde_json::to_writer(&mut writer, &reply).is_err() {
        code = 7;
        bytes = serde_json::to_vec(&Response::error(
            7,
            "response exceeds byte limit; reduce --limit",
        ))?;
    }
    if cfg.audit {
        tracing::info!(target: AUDIT_TARGET, uid, gid = peer.gid(), command = %label, code,
            duration_ms = start.elapsed().as_millis() as u64, "inspection requested");
    }
    bytes.push(b'\n');
    // Give an expired request a short chance to report the timeout.
    let remaining = cfg
        .request_timeout
        .saturating_sub(start.elapsed())
        .max(std::time::Duration::from_millis(50));
    timeout(remaining, stream.write_all(&bytes)).await??;
    Ok(())
}

fn needs_scan_permit(cmd: &Command) -> bool {
    match cmd {
        Command::Lookup {
            action:
                Lookup::List
                | Lookup::Shards
                | Lookup::Diagnose
                | Lookup::Consumers
                | Lookup::Producers
                | Lookup::Usage
                | Lookup::Batch
                | Lookup::Test
                | Lookup::Scan
                | Lookup::Sample
                | Lookup::Covering
                | Lookup::LessSpecific
                | Lookup::MoreSpecific
                | Lookup::Locate
                | Lookup::Compare
                | Lookup::Partitions
                | Lookup::PartitionStats,
            ..
        }
        | Command::Bgp {
            action:
                Bgp::Vrfs
                | Bgp::Routers
                | Bgp::Sync
                | Bgp::Families
                | Bgp::Retained
                | Bgp::Paths
                | Bgp::Events,
            ..
        }
        | Command::Dns {
            action: Dns::Pending,
            ..
        }
        | Command::Listener {
            action: Listener::Match,
            ..
        }
        | Command::Processor {
            action: Processor::Graph | Processor::Route,
            ..
        }
        | Command::Cache {
            action: Cache::Consistency,
        }
        | Command::Doctor
        | Command::Item {
            action: Item::List, ..
        } => true,
        Command::Host { host, .. } => host.parse::<uuid::Uuid>().is_err(),
        Command::Endpoint { endpoint, .. } => endpoint.parse::<uuid::Uuid>().is_err(),
        Command::Listener { listener, .. } => listener.parse::<uuid::Uuid>().is_err(),
        Command::Processor {
            processor: Some(p), ..
        } => p.parse::<uuid::Uuid>().is_err(),
        _ => false,
    }
}

struct Limited<'a>(&'a mut Vec<u8>, usize);
impl Write for Limited<'_> {
    fn write(&mut self, b: &[u8]) -> std::io::Result<usize> {
        if b.len() > self.1 - self.0.len() {
            return Err(ErrorKind::WriteZero.into());
        }
        self.0.extend_from_slice(b);
        Ok(b.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::symlink;

    #[tokio::test]
    async fn never_steals_live_sockets_or_deletes_replacements() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let cfg = Inspect {
            socket: dir.path().join("private/control.sock"),
            ..Inspect::default()
        };
        let (listener, guard) = bind(&cfg)?;
        assert!(bind(&cfg).is_err());
        drop(listener);
        fs::remove_file(&cfg.socket)?;
        fs::write(&cfg.socket, b"replacement")?;
        drop(guard);
        assert!(bind(&cfg).is_err());
        assert_eq!(fs::read(&cfg.socket)?, b"replacement");
        fs::remove_file(&cfg.socket)?;
        symlink(dir.path().join("other"), &cfg.socket)?;
        assert!(bind(&cfg).is_err());
        Ok(())
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn only_one_contender_recovers_a_stale_socket() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let cfg = Inspect {
            socket: dir.path().join("run/control.sock"),
            ..Inspect::default()
        };
        fs::DirBuilder::new()
            .mode(0o700)
            .create(dir.path().join("run"))?;
        drop(UnixListener::bind(&cfg.socket)?);
        let barrier = Arc::new(tokio::sync::Barrier::new(4));
        let mut contenders = JoinSet::new();
        for _ in 0..4 {
            let barrier = barrier.clone();
            let cfg = cfg.clone();
            contenders.spawn(async move {
                barrier.wait().await;
                bind(&cfg)
            });
        }
        let results = contenders.join_all().await;
        let errors: Vec<_> = results.iter().filter_map(|r| r.as_ref().err()).collect();
        assert_eq!(errors.len(), 3, "{errors:?}");
        let mut winners = results.into_iter().flatten();
        let (listener, guard) = winners.next().context("no listener bound")?;
        assert!(winners.next().is_none());
        let _client = UnixStream::connect(&cfg.socket).await?;
        listener.accept().await?;
        drop(listener);
        assert!(bind(&cfg).is_err(), "guard still owns the socket");
        drop(guard);
        assert!(!cfg.socket.exists());
        drop(bind(&cfg)?);
        fs::set_permissions(dir.path().join("run"), fs::Permissions::from_mode(0o777))?;
        assert!(bind(&cfg).is_err());
        Ok(())
    }

    #[test]
    fn scan_permit_gates_expensive_commands_and_name_scans() {
        let id = uuid::Uuid::now_v7().to_string();
        assert!(!needs_scan_permit(&Command::Status));
        assert!(!needs_scan_permit(&Command::Host {
            action: Get::Get,
            host: id.clone(),
        }));
        assert!(needs_scan_permit(&Command::Host {
            action: Get::Get,
            host: "web".into(),
        }));
        assert!(!needs_scan_permit(&Command::Processor {
            action: Processor::Get,
            processor: Some(id),
        }));
        assert!(needs_scan_permit(&Command::Processor {
            action: Processor::Get,
            processor: Some("enrich".into()),
        }));
        assert!(needs_scan_permit(&Command::Processor {
            action: Processor::Graph,
            processor: None,
        }));
        assert!(needs_scan_permit(&Command::Lookup {
            action: Lookup::Batch,
            table: Some("geo".into()),
        }));
        assert!(needs_scan_permit(&Command::Lookup {
            action: Lookup::Test,
            table: Some("enrich".into()),
        }));
        assert!(needs_scan_permit(&Command::Lookup {
            action: Lookup::Shards,
            table: Some("routes".into()),
        }));
        assert!(needs_scan_permit(&Command::Bgp {
            action: Bgp::Paths,
            address: Some("10.0.0.1".into()),
        }));
    }
}
