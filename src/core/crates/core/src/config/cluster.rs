// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use anyhow::{Context, Result};
use axum::http::HeaderValue;
use deadpool_postgres::{Config as PostgresConfig, PoolConfig};
use serde::{Deserialize, Serialize};
use std::net::SocketAddr;
use std::time::Duration;
use utoipa::ToSchema;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Forwarder {
    pub worker_count: usize,
    #[serde(flatten)]
    pub batch: super::Batch,
    pub channel: super::Channel,
    pub compression: super::OtapCompression,
}

impl Forwarder {
    pub fn validate(&mut self) -> Result<()> {
        if self.worker_count == 0 {
            self.worker_count = super::default_worker_count();
        }
        self.batch.validate()?;
        self.channel.validate()?;
        self.channel.validate_no_write_through()?;
        Ok(())
    }
}

impl Default for Forwarder {
    fn default() -> Self {
        Self {
            worker_count: super::default_worker_count(),
            batch: super::Batch::default(),
            channel: super::Channel::default(),
            compression: super::OtapCompression::default(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Grpc {
    pub address: SocketAddr,
    pub tls: Option<super::Tls>,
    pub bearer: Option<String>,
}

impl Grpc {
    pub fn validate(&self) -> Result<()> {
        if let Some(tls) = &self.tls {
            tls.validate()?;
            tls.validate_client()?;
            tls.validate_server()?;
        }
        Ok(())
    }
}

impl Default for Grpc {
    fn default() -> Self {
        Self {
            address: "0.0.0.0:4636".parse().unwrap(),
            tls: None,
            bearer: None,
        }
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct InterNode {
    pub forwarder: Forwarder,
    pub grpc: Grpc,
    pub link_check: LinkCheck,
}

impl InterNode {
    pub fn validate(&mut self) -> Result<()> {
        self.forwarder.validate()?;
        self.grpc.validate()?;
        self.link_check.validate()?;
        Ok(())
    }
}

/// How a main node checks that it can reach each peer's inter-node gRPC port
/// (`cluster_node_links`).
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct LinkCheck {
    /// Between two rounds, one probe per peer.
    #[serde(with = "crate::common::serde::duration_seconds")]
    pub interval: Duration,
    /// For one probe, connect and answer together.
    #[serde(with = "crate::common::serde::duration_seconds")]
    pub timeout: Duration,
}

impl Default for LinkCheck {
    fn default() -> Self {
        Self {
            interval: Duration::from_secs(15),
            timeout: Duration::from_secs(5),
        }
    }
}

impl LinkCheck {
    pub fn validate(&self) -> Result<()> {
        // a zero timeout fails every probe before it starts
        anyhow::ensure!(
            self.interval.as_secs() <= u64::from(u32::MAX),
            "link check interval too large"
        );
        anyhow::ensure!(
            !self.timeout.is_zero(),
            "cluster.inter_node.link_check.timeout must be at least 1 second"
        );
        // a round has to end before the next one starts
        anyhow::ensure!(
            self.timeout < self.interval,
            "cluster.inter_node.link_check.timeout ({}s) must be less than \
             cluster.inter_node.link_check.interval ({}s)",
            self.timeout.as_secs(),
            self.interval.as_secs()
        );
        Ok(())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
// no deny_unknown_fields: written by each node and read by its peers, which may
// run another version during a rolling upgrade
pub struct NodeMetadata {
    pub advertise_address: String,
}

impl NodeMetadata {
    pub fn validate(&self) -> Result<()> {
        Ok(())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Cluster {
    pub node_id: Uuid,
    pub node_name: String,
    #[serde(
        with = "crate::common::serde::duration_seconds",
        default = "default_heartbeat_timeout"
    )]
    pub heartbeat_timeout: Duration,
    #[serde(
        with = "crate::common::serde::duration_seconds",
        default = "default_heartbeat_interval"
    )]
    pub heartbeat_interval: Duration,
    /// How old a node's heartbeat may get before the leader takes the node for
    /// failed and moves its hosts away. Capped at `heartbeat_timeout`.
    #[serde(
        with = "crate::common::serde::duration_seconds",
        default = "default_heartbeat_stale_after"
    )]
    pub heartbeat_stale_after: Duration,
    pub metadata: NodeMetadata,
    #[serde(default)]
    pub inter_node: InterNode,
}

impl Cluster {
    pub fn heartbeat(&self) -> Heartbeat {
        Heartbeat {
            heartbeat_interval: self.heartbeat_interval,
            heartbeat_stale_after: self.heartbeat_stale_after,
            heartbeat_timeout: self.heartbeat_timeout,
        }
    }

    pub fn validate(&mut self) -> Result<()> {
        let mut heartbeat = self.heartbeat();
        heartbeat.validate()?;
        self.heartbeat_stale_after = heartbeat.heartbeat_stale_after;
        self.metadata.validate()?;
        self.inter_node.validate()?;
        Ok(())
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Heartbeat {
    #[serde(with = "crate::common::serde::duration_seconds")]
    pub heartbeat_interval: Duration,
    #[serde(with = "crate::common::serde::duration_seconds")]
    pub heartbeat_stale_after: Duration,
    #[serde(with = "crate::common::serde::duration_seconds")]
    pub heartbeat_timeout: Duration,
}

impl Heartbeat {
    pub fn validate(&mut self) -> Result<()> {
        // Bound both the timer and PostgreSQL's make_interval arithmetic.
        anyhow::ensure!(
            self.heartbeat_timeout.as_secs() <= u64::from(u32::MAX),
            "heartbeat timeout too large"
        );
        // a zero period panics in the heartbeat ticker
        anyhow::ensure!(
            !self.heartbeat_interval.is_zero(),
            "cluster.heartbeat_interval must be at least 1 second"
        );
        // At or below the interval, a healthy node is expired between two of its
        // own heartbeats: the leader moves its hosts away and deletes it, it
        // registers and reloads again, every interval.
        anyhow::ensure!(
            self.heartbeat_timeout > self.heartbeat_interval,
            "cluster.heartbeat_timeout ({}s) must be greater than cluster.heartbeat_interval ({}s)",
            self.heartbeat_timeout.as_secs(),
            self.heartbeat_interval.as_secs()
        );
        // Same reason, one step earlier: its hosts are failed over between two
        // of its own heartbeats.
        anyhow::ensure!(
            self.heartbeat_stale_after > self.heartbeat_interval,
            "cluster.heartbeat_stale_after ({}s) must be greater than cluster.heartbeat_interval ({}s)",
            self.heartbeat_stale_after.as_secs(),
            self.heartbeat_interval.as_secs()
        );
        // an expired node is never live: its hosts leave before it is deleted
        self.heartbeat_stale_after = self.heartbeat_stale_after.min(self.heartbeat_timeout);
        Ok(())
    }
}

/// Cluster-wide balancing policy, stored in the database under `configs.cluster`
/// and read by the leader every tick.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct ClusterPolicy {
    /// How many live nodes may carry hosts; the rest are kept empty as spares
    /// that a failed node's hosts move to as one block. `0` means every live node.
    pub max_active_nodes: usize,
}

impl ClusterPolicy {
    pub fn validate(&mut self) -> Result<()> {
        Ok(())
    }
}

fn default_heartbeat_timeout() -> Duration {
    Duration::from_secs(60)
}

fn default_heartbeat_stale_after() -> Duration {
    Duration::from_secs(20)
}

fn default_heartbeat_interval() -> Duration {
    Duration::from_secs(5)
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct CorsConfig {
    #[serde(with = "crate::common::serde::header_value_vec")]
    pub allow_origins: Vec<HeaderValue>,
}

impl CorsConfig {
    pub fn validate(&self) -> Result<()> {
        for origin in &self.allow_origins {
            let _ = origin.to_str().context("invalid CORS allow_origin")?;
        }
        Ok(())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Api {
    // not the `Default` below: see there
    #[serde(default = "default_true")]
    pub enabled: bool,
    pub addr: SocketAddr,
    pub tls: Option<super::Tls>,
    pub cors: Option<CorsConfig>,
    pub auth: BackendAuth,
}

impl Default for Api {
    /// Used when `backend` has no `api` block at all, which means this node does
    /// not serve the API. Within a block that is present, `enabled` defaults to
    /// true instead, since writing the block at all asks for the API.
    fn default() -> Self {
        Self {
            enabled: false,
            addr: "0.0.0.0:8080".parse().unwrap(),
            tls: None,
            cors: None,
            auth: BackendAuth::default(),
        }
    }
}

impl Api {
    pub fn validate(&self) -> anyhow::Result<()> {
        if let Some(tls) = &self.tls {
            tls.validate()?;
            tls.validate_server()?;
        }
        if let Some(cors) = &self.cors {
            cors.validate()?;
        }
        self.auth.validate()?;
        Ok(())
    }
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct LocalAuth {
    /// Used as `iss` claim
    pub jwt_issuer: String,
    #[serde(with = "crate::common::serde::duration_seconds")]
    pub access_token_ttl: Duration,
    #[serde(with = "crate::common::serde::duration_seconds")]
    pub refresh_token_ttl: Duration,
}

impl Default for LocalAuth {
    fn default() -> Self {
        Self {
            jwt_issuer: "patrolli".into(),
            access_token_ttl: Duration::from_secs(15 * 60),
            refresh_token_ttl: Duration::from_secs(7 * 24 * 60 * 60),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct TokenPolicy {
    #[serde(with = "crate::common::serde::duration_seconds")]
    pub access_token_ttl: Duration,
    #[serde(with = "crate::common::serde::duration_seconds")]
    pub refresh_token_ttl: Duration,
}

impl TokenPolicy {
    pub fn validate(&self) -> Result<()> {
        for ttl in [self.access_token_ttl, self.refresh_token_ttl] {
            anyhow::ensure!(
                (1..=u32::MAX as u64).contains(&ttl.as_secs()),
                "token TTL must be between 1 and 4294967295 seconds"
            );
        }
        Ok(())
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RuntimePolicy {
    #[serde(with = "crate::common::serde::duration_millis")]
    pub internal_metrics_interval: Duration,
    #[serde(with = "crate::common::serde::duration_seconds")]
    pub watcher_interval: Duration,
}

impl RuntimePolicy {
    pub fn validate(&self) -> Result<()> {
        anyhow::ensure!(
            !self.internal_metrics_interval.is_zero(),
            "internal_metrics_interval must be positive"
        );
        anyhow::ensure!(
            (1..=u32::MAX as u64).contains(&self.watcher_interval.as_secs()),
            "watcher_interval must be between 1 and 4294967295 seconds"
        );
        Ok(())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default, deny_unknown_fields)]
pub struct BackendAuth {
    pub local: LocalAuth,
    pub oidc: Option<OidcAuth>,
}

impl BackendAuth {
    pub fn validate(&self) -> anyhow::Result<()> {
        if let Some(oidc) = &self.oidc {
            oidc.validate()?;
        }

        Ok(())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Backend {
    #[serde(default)]
    pub api: Api,
    pub db_url: String,
    pub db_tls: Option<super::Tls>,
    #[serde(default = "default_db_pool_size")]
    pub db_pool_size: usize,
    /// Start on a PostgreSQL server older than `db::MIN_POSTGRES_VERSION`.
    #[serde(default)]
    pub db_skip_version_check: bool,
    pub cluster: Cluster,
    #[serde(
        with = "crate::common::serde::duration_seconds",
        default = "default_watcher_interval"
    )]
    pub watcher_interval: Duration,
}

fn default_db_pool_size() -> usize {
    20
}

fn default_watcher_interval() -> Duration {
    Duration::from_secs(5)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct OidcAuth {
    pub issuer: String,
    pub jwks_url: String,
    /// Required `aud` on incoming tokens: the client id the ID token was issued for.
    pub audience: String,
    /// Dot path to the claim that is matched against `users.username`, e.g. `ext.login`.
    pub username_claim_path: String,
    pub tls: Option<super::Tls>,
}

impl OidcAuth {
    fn validate(&self) -> anyhow::Result<()> {
        anyhow::ensure!(
            !self.issuer.trim().is_empty(),
            "oidc.issuer must not be empty"
        );
        anyhow::ensure!(
            !self.jwks_url.trim().is_empty(),
            "oidc.jwks_url must not be empty"
        );
        anyhow::ensure!(
            !self.audience.trim().is_empty(),
            "oidc.audience must not be empty"
        );
        anyhow::ensure!(
            !self.username_claim_path.trim().is_empty(),
            "oidc.username_claim_path must not be empty"
        );
        if let Some(tls) = &self.tls {
            tls.validate()?;
            tls.validate_client()?;
        }
        Ok(())
    }
}

impl Backend {
    pub fn validate(&mut self) -> anyhow::Result<()> {
        if self.db_pool_size == 0 {
            self.db_pool_size = default_db_pool_size();
        }
        let _ = self.get_db_config()?;
        self.api.validate()?;
        if let Some(tls) = &self.db_tls {
            tls.validate()?;
            tls.validate_client()?;
        }
        self.cluster.validate()?;
        Ok(())
    }

    pub fn get_db_config(&self) -> anyhow::Result<PostgresConfig> {
        let mut config = PostgresConfig::new();
        config.url = Some(self.db_url.clone());
        config.pool = Some(PoolConfig {
            max_size: self.db_pool_size,
            ..Default::default()
        });
        let _ = config.get_pg_config()?;
        Ok(config)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cluster(heartbeat_interval: u64, heartbeat_timeout: u64) -> Cluster {
        cluster_with_stale_after(heartbeat_interval, heartbeat_timeout, heartbeat_timeout)
    }

    fn cluster_with_stale_after(
        heartbeat_interval: u64,
        heartbeat_timeout: u64,
        heartbeat_stale_after: u64,
    ) -> Cluster {
        Cluster {
            node_id: Uuid::nil(),
            node_name: "node".to_string(),
            heartbeat_timeout: Duration::from_secs(heartbeat_timeout),
            heartbeat_interval: Duration::from_secs(heartbeat_interval),
            heartbeat_stale_after: Duration::from_secs(heartbeat_stale_after),
            metadata: NodeMetadata {
                advertise_address: "127.0.0.1:4636".to_string(),
            },
            inter_node: InterNode::default(),
        }
    }

    #[test]
    fn the_default_heartbeat_settings_validate() {
        let mut config: Cluster = serde_yaml_ng::from_str(
            "node_id: 019d8eec-203e-7e83-895e-6a07d6f2f58e\n\
             node_name: node\n\
             metadata:\n  advertise_address: 127.0.0.1:4636\n",
        )
        .unwrap();
        config.validate().unwrap();
        assert_eq!(config.heartbeat_interval, Duration::from_secs(5));
        assert_eq!(config.heartbeat_stale_after, Duration::from_secs(20));
        assert_eq!(config.heartbeat_timeout, Duration::from_secs(60));
    }

    #[test]
    fn a_stale_threshold_has_to_outlast_the_interval() {
        cluster_with_stale_after(5, 60, 6).validate().unwrap();

        for stale_after in [5, 3, 0] {
            let err = cluster_with_stale_after(5, 60, stale_after)
                .validate()
                .unwrap_err()
                .to_string();
            assert_eq!(
                err,
                format!(
                    "cluster.heartbeat_stale_after ({stale_after}s) must be greater than \
                     cluster.heartbeat_interval (5s)"
                )
            );
        }
    }

    #[test]
    fn a_stale_threshold_past_the_timeout_is_capped_to_it() {
        // the default threshold next to a short explicit timeout
        let mut config = cluster_with_stale_after(1, 3, 20);
        config.validate().unwrap();
        assert_eq!(config.heartbeat_stale_after, Duration::from_secs(3));

        let mut config = cluster_with_stale_after(5, 60, 20);
        config.validate().unwrap();
        assert_eq!(config.heartbeat_stale_after, Duration::from_secs(20));
    }

    #[test]
    fn a_heartbeat_timeout_has_to_outlast_the_interval() {
        // the smallest margin whole seconds allow
        cluster(1, 2).validate().unwrap();
        cluster(5, 15).validate().unwrap();

        for (interval, timeout) in [(5, 5), (5, 3), (1, 0)] {
            let err = cluster(interval, timeout)
                .validate()
                .unwrap_err()
                .to_string();
            assert_eq!(
                err,
                format!(
                    "cluster.heartbeat_timeout ({timeout}s) must be greater than \
                     cluster.heartbeat_interval ({interval}s)"
                )
            );
        }
    }

    #[test]
    fn a_link_check_timeout_has_to_fit_in_the_interval() {
        let link_check = |interval, timeout| LinkCheck {
            interval: Duration::from_secs(interval),
            timeout: Duration::from_secs(timeout),
        };
        LinkCheck::default().validate().unwrap();
        assert_eq!(LinkCheck::default().interval, Duration::from_secs(15));
        assert_eq!(LinkCheck::default().timeout, Duration::from_secs(5));
        link_check(2, 1).validate().unwrap();

        for (interval, timeout) in [(5, 5), (5, 6)] {
            let err = link_check(interval, timeout)
                .validate()
                .unwrap_err()
                .to_string();
            assert_eq!(
                err,
                format!(
                    "cluster.inter_node.link_check.timeout ({timeout}s) must be less than \
                     cluster.inter_node.link_check.interval ({interval}s)"
                )
            );
        }
        let err = link_check(5, 0).validate().unwrap_err().to_string();
        assert_eq!(
            err,
            "cluster.inter_node.link_check.timeout must be at least 1 second"
        );

        // through the cluster config, where a node reads it
        let mut config = cluster(5, 60);
        config.inter_node.link_check = link_check(1, 1);
        assert!(config.validate().is_err());
    }

    #[test]
    fn a_zero_heartbeat_interval_is_rejected() {
        let err = cluster(0, 15).validate().unwrap_err().to_string();
        assert_eq!(err, "cluster.heartbeat_interval must be at least 1 second");
    }
}
