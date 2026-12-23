// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use sea_query::extension::postgres::{PgBinOper, PgFunc};
use sea_query::{Expr, ExprTrait, Iden, Value};
use serde_repr::{Deserialize_repr, Serialize_repr};
use std::fmt::{Display, Formatter};
use std::str::FromStr;
use utoipa::ToSchema;

#[derive(Iden)]
pub enum ClusterNodes {
    Table,
    NodeId,
    Name,
    OpStatus,
    IsLeader,
    LastHeartbeat,
    HeartbeatStaleAfter,
    HeartbeatTimeout,
    Metadata,
}

#[derive(Iden)]
pub enum ClusterStandbyNodes {
    Table,
    NodeId,
    Name,
    LastHeartbeat,
    HeartbeatTimeout,
    Metadata,
}

#[derive(Iden)]
pub enum ClusterLogs {
    Table,
    Ts,
    /// Insertion order, which `Ts` cannot give within one transaction.
    Seq,
    NodeId,
    Resource,
    ResourceId,
    Op,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ClusterLogResource {
    Host,
    HostEndpoint,
    Item,
    Listener,
    ListenerItem,
    ListenerEndpoint,
    LookupTable,
    Processor,
    Sink,
    ClusterNode,
}

impl ClusterLogResource {
    pub fn as_str(&self) -> &'static str {
        match self {
            ClusterLogResource::Host => "host",
            ClusterLogResource::HostEndpoint => "host_endpoint",
            ClusterLogResource::Item => "item",
            ClusterLogResource::Listener => "listener",
            ClusterLogResource::ListenerItem => "listener_item",
            ClusterLogResource::ListenerEndpoint => "listener_endpoint",
            ClusterLogResource::LookupTable => "lookup_table",
            ClusterLogResource::Processor => "processor",
            ClusterLogResource::Sink => "sink",
            ClusterLogResource::ClusterNode => "cluster_node",
        }
    }
}

impl Display for ClusterLogResource {
    fn fmt(&self, f: &mut Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}", self.as_str())
    }
}

impl FromStr for ClusterLogResource {
    type Err = anyhow::Error;

    fn from_str(s: &str) -> anyhow::Result<Self, Self::Err> {
        match s {
            "host" => Ok(ClusterLogResource::Host),
            "host_endpoint" => Ok(ClusterLogResource::HostEndpoint),
            "item" => Ok(ClusterLogResource::Item),
            "listener" => Ok(ClusterLogResource::Listener),
            "listener_item" => Ok(ClusterLogResource::ListenerItem),
            "listener_endpoint" => Ok(ClusterLogResource::ListenerEndpoint),
            "lookup_table" => Ok(ClusterLogResource::LookupTable),
            "processor" => Ok(ClusterLogResource::Processor),
            "sink" => Ok(ClusterLogResource::Sink),
            "cluster_node" => Ok(ClusterLogResource::ClusterNode),
            _ => Err(anyhow::anyhow!("invalid ClusterLogResources value")),
        }
    }
}

#[derive(Iden)]
pub enum ClusterNodeLinks {
    Table,
    SrcNodeId,
    DstNodeId,
    DstAddress,
    Status,
    Reason,
    PeerVersion,
    StateSince,
}

/// What a node found when it dialed a peer on the inter-node gRPC port
/// (`cluster_node_links.status`). Each failure names a different fix.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum LinkStatus {
    Ok,
    /// The peer answered, on another version: the link itself works.
    VersionSkew,
    /// No answer in time: a firewall that drops, or a host that is gone.
    Timeout,
    /// The host answered that nothing listens there.
    Refused,
    /// The connection could not be made for another reason (no route, reset,
    /// an address that does not resolve).
    Unreachable,
    Tls,
    /// The peer rejected the bearer token.
    Unauthenticated,
    /// Another node answered at the peer's advertise address.
    WrongIdentity,
    Error,
}

impl LinkStatus {
    pub fn as_str(&self) -> &'static str {
        match self {
            LinkStatus::Ok => "ok",
            LinkStatus::VersionSkew => "version_skew",
            LinkStatus::Timeout => "timeout",
            LinkStatus::Refused => "refused",
            LinkStatus::Unreachable => "unreachable",
            LinkStatus::Tls => "tls",
            LinkStatus::Unauthenticated => "unauthenticated",
            LinkStatus::WrongIdentity => "wrong_identity",
            LinkStatus::Error => "error",
        }
    }

    /// Whether the peer can be talked to.
    pub fn is_reachable(&self) -> bool {
        matches!(self, LinkStatus::Ok | LinkStatus::VersionSkew)
    }
}

impl Display for LinkStatus {
    fn fmt(&self, f: &mut Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}", self.as_str())
    }
}

impl FromStr for LinkStatus {
    type Err = anyhow::Error;

    fn from_str(s: &str) -> anyhow::Result<Self, Self::Err> {
        match s {
            "ok" => Ok(LinkStatus::Ok),
            "version_skew" => Ok(LinkStatus::VersionSkew),
            "timeout" => Ok(LinkStatus::Timeout),
            "refused" => Ok(LinkStatus::Refused),
            "unreachable" => Ok(LinkStatus::Unreachable),
            "tls" => Ok(LinkStatus::Tls),
            "unauthenticated" => Ok(LinkStatus::Unauthenticated),
            "wrong_identity" => Ok(LinkStatus::WrongIdentity),
            "error" => Ok(LinkStatus::Error),
            _ => Err(anyhow::anyhow!("invalid LinkStatus value")),
        }
    }
}

#[derive(Iden)]
pub enum Hosts {
    Table,
    HostId,
    Name,
    AdmStatus,
    Labels,
    LastUpdated,
    MonitoredBy,
    StickyMonitoredBy,
    Timezone,
}

#[derive(Iden)]
pub enum Templates {
    Table,
    TemplateId,
    Name,
    Labels,
}

#[derive(Iden)]
pub enum TemplateLinks {
    Table,
    TemplateLinkId,
    TemplateId,
    LinkToTemplateId,
}

#[derive(Iden)]
pub enum HostTemplates {
    Table,
    HostTemplateId,
    HostId,
    TemplateId,
}

#[derive(Iden)]
pub enum Listeners {
    Table,
    ListenerId,
    Name,
    Type,
    AdmStatus,
    Labels,
    LastUpdated,
    WorkerCount,
    BatchSize,
    BatchTimeoutMs,
    Config,
    DisableClusterForwarding,
}

#[derive(Iden)]
pub enum HostEndpoints {
    Table,
    EndpointId,
    HostId,
    Name,
    Type,
    AdmStatus,
    LastUpdated,
    Config,
}

#[derive(Iden)]
pub enum Processors {
    Table,
    ProcessorId,
    Name,
    Type,
    AdmStatus,
    LastUpdated,
    Config,
}

#[derive(Iden)]
pub enum ProcessorInputs {
    Table,
    ProcessorId,
    InputId,
}

#[derive(Iden)]
pub enum Items {
    Table,
    ItemId,
    HostTemplateId,
    TemplateItemId,
    ListenerId,
    EndpointId,
    Type,
    Flags,
    AdmStatus,
    Name,
    Schedule,
    TimeoutMs,
    Retry,
    LastUpdated,
    Config,
    Labels,
}

#[derive(Iden)]
pub enum ItemProcessors {
    Table,
    ItemId,
    ProcessorId,
}

#[derive(Iden)]
pub enum Sinks {
    Table,
    SinkId,
    Name,
    Type,
    AdmStatus,
    Labels,
    LastUpdated,
    WorkerCount,
    BatchSize,
    BatchTimeoutMs,
    Channel,
    Retry,
    Config,
}

#[derive(Iden)]
pub enum SinkInputs {
    Table,
    SinkId,
    InputId,
}

#[derive(Iden)]
pub enum Configs {
    Table,
    Key,
    Val,
    LastUpdated,
}

/// `Type`/`Source` and `KeyType`/`Key` are tag-and-body pairs: the enum's
/// discriminant lives in the `TEXT` column and its variant payload in the
/// `JSONB` one, recombined on read by [`crate::db::query::LookupTableColumn`].
#[derive(Iden)]
pub enum LookupTables {
    Table,
    LookupTableId,
    Name,
    Type,
    AdmStatus,
    Labels,
    LastUpdated,
    Source,
    KeyType,
    Key,
}

#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub enum LookupTableColumn {
    LookupTableId,
    Name,
    Type,
    AdmStatus,
    Labels,
    LastUpdated,
    Source,
    SourceEmbed,
    KeyType,
    Key,
    KeyEmbed,
}

impl LookupTableColumn {
    pub fn as_str(&self) -> &'static str {
        match self {
            LookupTableColumn::LookupTableId => "lookup_table_id",
            LookupTableColumn::Name => "name",
            LookupTableColumn::Type => "type",
            LookupTableColumn::AdmStatus => "adm_status",
            LookupTableColumn::Labels => "labels",
            LookupTableColumn::LastUpdated => "last_updated",
            LookupTableColumn::Source => "source",
            LookupTableColumn::SourceEmbed => "source_embed",
            LookupTableColumn::KeyType => "key_type",
            LookupTableColumn::Key => "key",
            LookupTableColumn::KeyEmbed => "key_embed",
        }
    }
}

impl Display for LookupTableColumn {
    fn fmt(&self, f: &mut Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}", self.as_str())
    }
}

impl From<LookupTableColumn> for Expr {
    fn from(value: LookupTableColumn) -> Self {
        match value {
            LookupTableColumn::LookupTableId => {
                Expr::col((LookupTables::Table, LookupTables::LookupTableId))
            }
            LookupTableColumn::Name => Expr::col((LookupTables::Table, LookupTables::Name)),
            LookupTableColumn::Type => Expr::col((LookupTables::Table, LookupTables::Type)),
            LookupTableColumn::AdmStatus => {
                Expr::col((LookupTables::Table, LookupTables::AdmStatus))
            }
            LookupTableColumn::Labels => Expr::col((LookupTables::Table, LookupTables::Labels)),
            LookupTableColumn::LastUpdated => {
                Expr::col((LookupTables::Table, LookupTables::LastUpdated))
            }
            LookupTableColumn::Source => Expr::col((LookupTables::Table, LookupTables::Source)),
            // `Source` and `Key` are internally tagged, so tag and body
            // recombine with a jsonb merge rather than the adjacent-tag
            // `json_build_object` of `SinkColumn::ConfigEmbed`. Neither body
            // carries a `type` key, so the merge shadows nothing.
            LookupTableColumn::SourceEmbed => Expr::from(PgFunc::json_build_object(vec![(
                Expr::val("type").cast_as("text"),
                Expr::col((LookupTables::Table, LookupTables::Type)),
            )]))
            .cast_as("jsonb")
            .binary(
                PgBinOper::Concatenate,
                Expr::col((LookupTables::Table, LookupTables::Source)),
            ),
            LookupTableColumn::KeyType => Expr::col((LookupTables::Table, LookupTables::KeyType)),
            LookupTableColumn::Key => Expr::col((LookupTables::Table, LookupTables::Key)),
            LookupTableColumn::KeyEmbed => Expr::from(PgFunc::json_build_object(vec![(
                Expr::val("type").cast_as("text"),
                Expr::col((LookupTables::Table, LookupTables::KeyType)),
            )]))
            .cast_as("jsonb")
            .binary(
                PgBinOper::Concatenate,
                Expr::col((LookupTables::Table, LookupTables::Key)),
            ),
        }
    }
}

pub const LOOKUP_TABLE_COLUMNS: [LookupTableColumn; 7] = [
    LookupTableColumn::LookupTableId,
    LookupTableColumn::Name,
    LookupTableColumn::AdmStatus,
    LookupTableColumn::Labels,
    LookupTableColumn::SourceEmbed,
    LookupTableColumn::KeyEmbed,
    LookupTableColumn::LastUpdated,
];

#[derive(Iden)]
pub enum AdministrationLevels {
    Table,
    LevelId,
    Name,
    SortOrder,
}

#[derive(Iden)]
pub enum Roles {
    Table,
    RoleId,
    BuiltinKey,
    Name,
    AdministrationLevelId,
    LastUpdated,
}

#[derive(Iden)]
pub enum RolePermissions {
    Table,
    RoleId,
    Action,
    Scope,
}

#[derive(Iden)]
pub enum Users {
    Table,
    UserId,
    RoleId,
    Username,
    PasswordHash,
    DisplayName,
    Email,
    AdmStatus,
    AllowSso,
    OidcSubject,
    LastUpdated,
}

#[derive(Iden)]
pub enum RefreshTokens {
    Table,
    TokenHash,
    UserId,
    ExpiresAt,
}

// the column name repeats the table name
#[allow(clippy::enum_variant_names)]
#[derive(Iden)]
pub enum Pipelines {
    Table,
    PipelineId,
    Name,
    OwnerUserId,
    AdmStatus,
    CreatedAt,
    LastUpdated,
}

#[derive(Iden)]
pub enum PipelineUserRoles {
    Table,
    PipelineId,
    UserId,
    Role,
    LastUpdated,
}

#[derive(Iden)]
pub enum PipelineHosts {
    Table,
    PipelineId,
    HostId,
}

#[derive(Iden)]
pub enum PipelineSinks {
    Table,
    PipelineId,
    SinkId,
}

#[derive(Iden)]
pub enum PipelineCanvases {
    Table,
    CanvasId,
    PipelineId,
    LastUpdated,
}

#[derive(Iden)]
pub enum PipelineNodes {
    Table,
    NodeId,
    CanvasId,
    Kind,
    PositionX,
    PositionY,
    LastUpdated,
}

#[derive(Iden)]
pub enum PipelineNodeSources {
    Table,
    NodeId,
    SourceProcessorId,
    GateProcessorId,
}

#[derive(Iden)]
pub enum PipelineNodeSourceItems {
    Table,
    NodeId,
    ItemId,
}

#[derive(Iden)]
pub enum PipelineNodeProcessorGroups {
    Table,
    NodeId,
    InputProcessorId,
    OutputProcessorId,
}

#[derive(Iden)]
pub enum PipelineNodeProcessors {
    Table,
    ProcessorId,
    NodeId,
    Position,
}

#[derive(Iden)]
pub enum PipelineNodeSinks {
    Table,
    NodeId,
    SinkId,
}

#[derive(Iden)]
pub enum PipelineNodeRelations {
    Table,
    CanvasId,
    FromNodeId,
    ToNodeId,
}

#[derive(Debug, Clone, Copy, Serialize_repr, Deserialize_repr, ToSchema)]
#[repr(i16)]
pub enum AdmStatus {
    Disabled = 0,
    Enabled = 1,
}

pub fn default_adm_status() -> AdmStatus {
    AdmStatus::Enabled
}

impl TryFrom<i16> for AdmStatus {
    type Error = anyhow::Error;

    fn try_from(value: i16) -> Result<Self, Self::Error> {
        match value {
            0 => Ok(AdmStatus::Disabled),
            1 => Ok(AdmStatus::Enabled),
            _ => Err(anyhow::anyhow!("invalid AdmStatus value")),
        }
    }
}

#[derive(Copy, Clone, Debug)]
pub enum ConfigKeys {
    Monitor,
    Cluster,
    Heartbeat,
    LinkCheck,
    Logger,
    Runtime,
    Auth,
}

impl From<ConfigKeys> for &str {
    fn from(value: ConfigKeys) -> Self {
        match value {
            ConfigKeys::Monitor => "monitor",
            ConfigKeys::Cluster => "cluster",
            ConfigKeys::Heartbeat => "heartbeat",
            ConfigKeys::LinkCheck => "link_check",
            ConfigKeys::Logger => "logger",
            ConfigKeys::Runtime => "runtime",
            ConfigKeys::Auth => "auth",
        }
    }
}

impl Display for ConfigKeys {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let name: &str = (*self).into();
        write!(f, "{}", name)
    }
}

impl From<ConfigKeys> for Expr {
    fn from(value: ConfigKeys) -> Self {
        Expr::Value(Value::String(Some(value.to_string())))
    }
}

#[repr(i16)]
pub enum ClusterOpStatus {
    Inactive = 0,
    Active = 1,
    Initializing = 2,
}

#[repr(i16)]
pub enum ClusterLogsOp {
    Upsert = 1,
    Delete = 2,
}

impl TryFrom<i16> for ClusterLogsOp {
    type Error = anyhow::Error;

    fn try_from(value: i16) -> Result<Self, Self::Error> {
        match value {
            1 => Ok(ClusterLogsOp::Upsert),
            2 => Ok(ClusterLogsOp::Delete),
            _ => Err(anyhow::anyhow!("invalid ClusterLogsOp value")),
        }
    }
}
