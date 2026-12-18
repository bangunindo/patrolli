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
    // Keep the listener open through Drop. Once closed and unlinked, its
    // inode number can immediately be reused by a replacement at this path.
    listener: UnixListener,
    path: PathBuf,
    dev: u64,
    ino: u64,
    _lock: fs::File,
}
impl Drop for Socket {
    fn drop(&mut self) {
        if let Ok(m) = self.path.symlink_metadata()
            && m.file_type().is_socket()
            && m.dev() == self.dev
            && m.ino() == self.ino
        {
            let _ = fs::remove_file(&self.path);
        }
    }
}

fn bind(cfg: &Inspect) -> Result<Socket> {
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
    let socket = Socket {
        listener,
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
    Ok(socket)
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
    let socket = bind(&cfg).context("bind inspection socket")?;
    let slots = Arc::new(Semaphore::new(cfg.max_connections));
    let ctx = Arc::new(handlers::Context {
        cfg,
        cache: cache::get_cache(),
        role,
    });
    Ok(Some(tokio::spawn(async move {
        let mut tasks = JoinSet::new();
        loop {
            tokio::select! {
                biased;
                _ = stop.cancelled() => break,
                Some(_) = tasks.join_next() => {},
                Ok(permit) = slots.clone().acquire_owned() => {
                    let stream = tokio::select! {
                        _ = stop.cancelled() => break,
                        s = socket.listener.accept() => match s {
                            Ok((s,_)) => s,
                            Err(e) => {
                                tracing::warn!(error = %e, "inspection accept failed");
                                tokio::time::sleep(std::time::Duration::from_millis(100)).await;
                                continue
                            }
                        }
                    };
                    let ctx = ctx.clone();
                    tasks.spawn(async move {
                        let _ = serve(ctx, stream, permit).await;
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
    permit: tokio::sync::OwnedSemaphorePermit,
) -> Result<()> {
    let peer = stream.peer_cred()?;
    let permit = Arc::new(permit);
    let uid = peer.uid();
    let start = Instant::now();
    let cfg = &ctx.cfg;
    let mut label = "invalid";
    let process = async {
        let reply = if uid != 0
            && uid != rustix::process::geteuid().as_raw()
            && cfg.group != Some(peer.gid())
        {
            Response::error(5, "permission denied")
        } else {
            match read_frame::<Request>(&mut stream, cfg.max_request_bytes).await {
                Err(e) if e.kind() == ErrorKind::FileTooLarge => {
                    Response::error(7, "request exceeds byte limit")
                }
                Err(_) => Response::error(2, "invalid request"),
                Ok(r) if r.version != VERSION => Response::error(9, "unsupported protocol version"),
                Ok(r) => {
                    label = r.command.label();
                    let ctx = ctx.clone();
                    let permit = permit.clone();
                    tokio::task::spawn_blocking(move || {
                        // Keep permits until work actually stops, even if the client times out.
                        let _slot = permit;
                        handlers::dispatch(&ctx, r.command, start + ctx.cfg.request_timeout)
                            .unwrap_or_else(|e| Response::error(2, e))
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
        bytes = serde_json::to_vec(&Response::error(7, "response exceeds byte limit"))?;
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
        let socket = bind(&cfg)?;
        assert!(bind(&cfg).is_err());
        fs::remove_file(&cfg.socket)?;
        fs::write(&cfg.socket, b"replacement")?;
        drop(socket);
        assert_eq!(fs::read(&cfg.socket)?, b"replacement");
        assert!(bind(&cfg).is_err());
        fs::remove_file(&cfg.socket)?;
        symlink(dir.path().join("other"), &cfg.socket)?;
        assert!(bind(&cfg).is_err());
        Ok(())
    }

    #[tokio::test]
    async fn cleanup_leaves_a_replacement_listener_reachable() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let cfg = Inspect {
            socket: dir.path().join("private/control.sock"),
            ..Inspect::default()
        };
        let socket = bind(&cfg)?;
        fs::remove_file(&cfg.socket)?;
        let replacement = UnixListener::bind(&cfg.socket)?;
        drop(socket);
        let _client = UnixStream::connect(&cfg.socket).await?;
        replacement.accept().await?;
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
        let socket = winners.next().context("no listener bound")?;
        assert!(winners.next().is_none());
        let _client = UnixStream::connect(&cfg.socket).await?;
        socket.listener.accept().await?;
        assert!(bind(&cfg).is_err(), "winner still owns the socket");
        drop(socket);
        assert!(!cfg.socket.exists());
        drop(bind(&cfg)?);
        fs::set_permissions(dir.path().join("run"), fs::Permissions::from_mode(0o777))?;
        assert!(bind(&cfg).is_err());
        Ok(())
    }
}
