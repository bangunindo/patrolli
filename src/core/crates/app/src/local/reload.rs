// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use super::{Diff, Runtime, diff::check_global, update_sources};
use anyhow::{Context, Result, ensure};
use patrolli::cache::processor::CompiledGraph;
use patrolli::common::shutdown::Shutdown;
use patrolli::config::{LocalFileConfig, PartialConfig};
use std::time::Instant;
use tokio::signal::unix::Signal;
use tokio_util::sync::CancellationToken;
use tracing::{error, info, warn};

fn parse(content: &str) -> Result<LocalFileConfig> {
    // Require `global` just as at startup. An empty/truncated file must not
    // deserialize as a default snapshot and remove the whole pipeline.
    let header = serde_yaml_ng::from_str::<PartialConfig>(content)?;
    ensure!(
        header.global.backend.is_none(),
        "global.backend requires a restart"
    );
    let mut conf: LocalFileConfig = serde_yaml_ng::from_str(content)?;
    conf.validate()?;
    Ok(conf)
}

async fn read(path: &str, current: &LocalFileConfig) -> Result<LocalFileConfig> {
    let content = tokio::fs::read_to_string(path)
        .await
        .context("read configuration")?;
    let next = tokio::task::spawn_blocking(move || parse(&content)).await??;
    check_global(&current.global, &next.global)?;
    Ok(next)
}

struct Prepared {
    logging: Option<crate::OutputPolicy>,
    graph: Option<CompiledGraph>,
    sinks: Vec<patrolli_sink::SinkUpdate>,
}

impl Runtime<'_> {
    pub async fn watch(
        &self,
        path: &str,
        mut hup: Signal,
        current: &mut LocalFileConfig,
        shutdown: &Shutdown,
    ) {
        let stop = shutdown.token();
        let mut recover = false;
        loop {
            // A single receiver coalesces additional HUPs while applying.
            tokio::select! {
                biased;
                _ = stop.cancelled() => return,
                Some(()) = hup.recv() => {}
            }
            // Once handover starts, finish the current operation before teardown
            // unless the process-wide shutdown budget has already run out.
            tokio::select! {
                _ = async {
                    stop.cancelled().await;
                    tokio::time::sleep(shutdown.deadline().remaining()).await;
                } => return,
                result = self.reload(path, current, &mut recover, &stop) => {
                    if let Err(e) = result {
                        warn!(error = %format!("{e:#}"), "configuration reload rejected");
                    }
                }
            }
        }
    }

    /// Only preflight errors propagate as a rejection. Once an operation can
    /// have affected a live worker, record the state to reconcile on retry.
    async fn reload(
        &self,
        path: &str,
        current: &mut LocalFileConfig,
        recover: &mut bool,
        stop: &CancellationToken,
    ) -> Result<()> {
        let started = Instant::now();
        info!("configuration reload started");
        let next = tokio::select! {
            biased;
            _ = stop.cancelled() => return Ok(()),
            result = read(path, current) => result?,
        };
        let mut diff = Diff::between(current, &next);
        if !*recover && !diff.changed() {
            info!("configuration reload unchanged");
            return Ok(());
        }
        if *recover {
            diff.sinks
                .recover(self.sinks.ids().await, &next.sinks, |s| s.id);
            diff.listeners
                .recover(self.listeners.ids().await, &next.listeners, |l| l.id);
        }
        let prepared = tokio::select! {
            biased;
            _ = stop.cancelled() => return Ok(()),
            result = self.prepare(&next, &diff) => result?,
        };
        let result = match self.publish(&next, &diff, prepared, stop).await {
            Ok(()) => {
                // Cache changes are now live even if a subsequent worker
                // operation fails. Diff the next file against those caches.
                let result = self.finish(&diff, stop).await;
                *current = next;
                result
            }
            Err(e) => Err(e),
        };
        *recover = result.is_err();
        if !stop.is_cancelled() {
            match result {
                Ok(()) => info!(
                    duration_ms = started.elapsed().as_millis() as u64,
                    "configuration reload complete"
                ),
                Err(e) => {
                    error!(error = %format!("{e:#}"), "configuration reload partially applied")
                }
            }
        }
        Ok(())
    }

    async fn prepare(&self, next: &LocalFileConfig, diff: &Diff<'_>) -> Result<Prepared> {
        let graph = diff
            .graph
            .then(|| CompiledGraph::prepare(&next.processors, &next.sinks))
            .transpose()?;
        let mut sinks = Vec::new();
        for &sink in &diff.sinks.upserts {
            sinks.push(
                self.sinks
                    .prepare(sink.clone())
                    .await
                    .with_context(|| format!("prepare sink {}", sink.id))?,
            );
        }
        let logging = diff
            .logger
            .then(|| crate::OutputPolicy::new(&next.global.logger.policy()));
        Ok(Prepared {
            graph,
            sinks,
            logging,
        })
    }

    async fn publish(
        &self,
        next: &LocalFileConfig,
        diff: &Diff<'_>,
        prepared: Prepared,
        stop: &CancellationToken,
    ) -> Result<()> {
        // Create destinations before publishing routes that send to them.
        for sink in prepared.sinks {
            ensure!(!stop.is_cancelled(), "shutting down");
            self.sinks.apply(sink).await.context("apply sink")?;
        }
        ensure!(!stop.is_cancelled(), "shutting down");
        if diff.tables {
            // The running loader picks up new and changed sources; unchanged
            // tables stay live, including mutable rows.
            self.cache.lookup_table.replace(&next.lookup_tables)?;
        }
        if let Some(graph) = prepared.graph {
            self.cache.processor.publish(graph);
        }
        update_sources(self.cache, next, diff);
        if diff.monitor {
            self.monitors.apply_config(&next.monitor).await;
        }
        if let Some(policy) = prepared.logging {
            self.logging.apply(policy);
        }
        if diff.metrics_interval {
            self.metrics_tx
                .send_replace(next.global.internal_metrics_interval);
        }
        Ok(())
    }

    async fn finish(&self, diff: &Diff<'_>, stop: &CancellationToken) -> Result<()> {
        for &id in &diff.listeners.removed {
            ensure!(!stop.is_cancelled(), "shutting down");
            self.listeners
                .close_listener(id)
                .await
                .with_context(|| format!("remove listener {id}"))?;
        }
        for &listener in &diff.listeners.upserts {
            ensure!(!stop.is_cancelled(), "shutting down");
            self.listeners
                .add(listener.clone())
                .await
                .with_context(|| format!("apply listener {}", listener.id))?;
        }
        for &id in &diff.sinks.removed {
            ensure!(!stop.is_cancelled(), "shutting down");
            self.sinks
                .close_sink(id)
                .await
                .with_context(|| format!("remove sink {id}"))?;
        }
        Ok(())
    }
}
