// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

//! Process-wide policies, including when the node is standing by. Heartbeats
//! read their policy in their own transaction, independently of this poll.

use super::Cluster;
use anyhow::{Context, Result};
use deadpool_postgres::Transaction;
use patrolli::common::interval::Interval;
use patrolli::config::MonitorConfig;
use patrolli::config::cluster::{ClusterPolicy, Heartbeat, LinkCheck, RuntimePolicy, TokenPolicy};
use patrolli::config::global::{Global, LoggingPolicy};
use patrolli::db::{Pool, schema::ConfigKeys};
use serde::Serialize;
use serde::de::DeserializeOwned;
use std::time::Duration;
use tokio::sync::watch;
use tokio_postgres::Row;
use tokio_util::sync::CancellationToken;
use tracing::{error, info, warn};

pub struct DynamicConfig {
    pub(crate) monitor: MonitorConfig,
    pub(crate) cluster: ClusterPolicy,
    pub metrics: Interval,
    pub(crate) poll: Interval,
    pub(crate) link: watch::Sender<LinkCheck>,
    pub(crate) heartbeat: Heartbeat,
    metrics_tx: watch::Sender<Duration>,
    poll_tx: watch::Sender<Duration>,
    logger: LoggingPolicy,
    auth: Option<TokenPolicy>,
    apply_logging: Box<dyn Fn(&LoggingPolicy) + Send + Sync>,
    apply_auth: Box<dyn Fn(TokenPolicy) + Send + Sync>,
}

impl DynamicConfig {
    pub async fn load(
        pool: &Pool,
        global: &Global,
        apply_logging: impl Fn(&LoggingPolicy) + Send + Sync + 'static,
        apply_auth: impl Fn(TokenPolicy) + Send + Sync + 'static,
    ) -> Result<Self> {
        let backend = global
            .backend
            .as_ref()
            .context("backend config is required")?;
        let cluster = &backend.cluster;
        // One transaction, in the same key order everywhere: concurrent
        // starters cannot seed a mix of two different nodes' YAML values.
        let mut client = pool.get().await.context("failed to get db connection")?;
        let tx = client
            .transaction()
            .await
            .context("start config transaction")?;
        let monitor = Cluster::db_config(
            &tx,
            ConfigKeys::Monitor,
            MonitorConfig::default(),
            MonitorConfig::validate,
        )
        .await?;
        let policy = Cluster::db_config(
            &tx,
            ConfigKeys::Cluster,
            ClusterPolicy::default(),
            ClusterPolicy::validate,
        )
        .await?;
        let heartbeat = from_yaml(
            &tx,
            ConfigKeys::Heartbeat,
            cluster.heartbeat(),
            Heartbeat::validate,
        )
        .await?;
        let link = from_yaml(
            &tx,
            ConfigKeys::LinkCheck,
            cluster.inter_node.link_check,
            |v| v.validate(),
        )
        .await?;
        let runtime = from_yaml(
            &tx,
            ConfigKeys::Runtime,
            RuntimePolicy {
                internal_metrics_interval: global.internal_metrics_interval,
                watcher_interval: backend.watcher_interval,
            },
            |v| v.validate(),
        )
        .await?;
        let logger = from_yaml(&tx, ConfigKeys::Logger, global.logger.policy(), |_| Ok(())).await?;
        // Workers without an API have default token lifetimes even when the
        // serving nodes use shorter ones. Only a serving node may seed auth.
        let auth = if backend.api.enabled {
            let local = &backend.api.auth.local;
            Some(
                from_yaml(
                    &tx,
                    ConfigKeys::Auth,
                    TokenPolicy {
                        access_token_ttl: local.access_token_ttl,
                        refresh_token_ttl: local.refresh_token_ttl,
                    },
                    |v| v.validate(),
                )
                .await?,
            )
        } else {
            None
        };
        tx.commit().await.context("commit config transaction")?;
        let (metrics_tx, metrics) = Interval::channel(runtime.internal_metrics_interval);
        let (poll_tx, poll) = Interval::channel(runtime.watcher_interval);
        apply_logging(&logger);
        if let Some(policy) = auth {
            apply_auth(policy);
        }
        Ok(Self {
            monitor,
            cluster: policy,
            metrics,
            poll,
            metrics_tx,
            poll_tx,
            heartbeat,
            link: watch::channel(link).0,
            logger,
            auth,
            apply_logging: Box::new(apply_logging),
            apply_auth: Box::new(apply_auth),
        })
    }

    pub(crate) async fn watch(&mut self, pool: &Pool, stop: &CancellationToken) {
        let run = async {
            loop {
                // Keep a long inventory poll reversible within five seconds.
                let delay = (*self.poll_tx.borrow()).min(Duration::from_secs(5));
                tokio::time::sleep(delay).await;
                if let Err(e) = self.refresh(pool).await {
                    warn!(error = %format!("{e:#}"), "failed to refresh runtime policies");
                }
            }
        };
        tokio::select! {
            _ = stop.cancelled() => {},
            _ = run => {},
        }
    }

    async fn refresh(&mut self, pool: &Pool) -> Result<()> {
        let rows = pool.get().await?.query(
            "SELECT key, val FROM configs WHERE key IN ('runtime', 'logger', 'auth', 'link_check')",
            &[],
        ).await?;
        if let Some(policy) = read(&rows, ConfigKeys::Runtime, RuntimePolicy::validate) {
            update(
                &self.metrics_tx,
                policy.internal_metrics_interval,
                "internal_metrics_interval",
            );
            update(&self.poll_tx, policy.watcher_interval, "watcher_interval");
        }
        if let Some(policy) = read(&rows, ConfigKeys::LinkCheck, LinkCheck::validate) {
            update(&self.link, policy, "link_check");
        }
        if let Some(policy) = read(&rows, ConfigKeys::Logger, |_| Ok(()))
            && self.logger != policy
        {
            (self.apply_logging)(&policy);
            self.logger = policy;
            info!("logger config applied");
        }
        if let Some(current) = &mut self.auth
            && let Some(policy) = read(&rows, ConfigKeys::Auth, TokenPolicy::validate)
            && *current != policy
        {
            (self.apply_auth)(policy);
            *current = policy;
            info!("token lifetime config applied");
        }
        Ok(())
    }
}

/// [`Cluster::db_config`] for a row this node's YAML seeds. A row that is
/// already there wins, so the file then says something the process does not
/// do: say so once, or a YAML edit followed by a restart changes nothing and
/// leaves no trace. Not a warning: after an edit made in the database, as
/// intended, every restart finds the two apart.
async fn from_yaml<T>(
    tx: &Transaction<'_>,
    key: ConfigKeys,
    seed: T,
    validate: fn(&mut T) -> Result<()>,
) -> Result<T>
where
    T: Clone + PartialEq + Serialize + DeserializeOwned,
{
    let stored = Cluster::db_config(tx, key, seed.clone(), validate).await?;
    if stored != seed {
        info!(%key, "config file value differs from the stored config, the stored one applies");
    }
    Ok(stored)
}

fn update<T: PartialEq>(tx: &watch::Sender<T>, next: T, setting: &'static str) {
    if *tx.borrow() != next {
        tx.send_replace(next);
        info!(setting, "runtime config applied");
    }
}

fn read<T: DeserializeOwned>(
    rows: &[Row],
    key: ConfigKeys,
    validate: fn(&T) -> Result<()>,
) -> Option<T> {
    let decode = || -> Result<T> {
        let name: &str = key.into();
        let row = rows
            .iter()
            .find(|r| r.get::<_, &str>(0) == name)
            .context("missing config row")?;
        let value = serde_json::from_value(row.try_get(1)?)?;
        validate(&value)?;
        Ok(value)
    };
    match decode() {
        Ok(value) => Some(value),
        Err(e) => {
            error!(%key, error = %format!("{e:#}"), "invalid runtime config, keeping the last good one");
            None
        }
    }
}
