// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

pub mod create_role;
pub mod delete_role;
pub mod get_role;
pub mod list_roles;
pub mod role_catalog;
pub mod update_role;

pub use create_role::create_role;
pub use delete_role::delete_role;
pub use get_role::get_role;
pub use list_roles::list_roles;
pub use role_catalog::role_catalog;
pub use update_role::update_role;

use crate::authorization::require;
use crate::error::ApiResultExt;
use crate::handlers::users::{
    AccountWriteLock, account_write_authorization, lock_account_write, require_users_view,
    user_authorization,
};
use crate::jwt::VerifiedSession;
use crate::response::ResponseError;
use axum::extract::{
    Json, Path,
    rejection::{JsonRejection, PathRejection},
};
use axum::http::StatusCode;
use chrono::{DateTime, Utc};
use patrolli::authz::{Action, Actor, BuiltinRole, Grant, Resource, Role};
use patrolli::db::authz::AuthorizationSnapshot;
use patrolli::db::models::serialize_utc_as_local;
use patrolli::db::schema::{AdministrationLevels as Levels, RolePermissions, Roles, Users};
use sea_query::{
    Asterisk, Expr, ExprTrait, Func, PostgresQueryBuilder, Query as DbQuery, SelectStatement,
};
use sea_query_postgres::PostgresBinder;
use serde::{Deserialize, Deserializer, Serialize};
use strum_macros::{AsRefStr, EnumString};
use tokio_postgres::{IsolationLevel, Row, Transaction, error::SqlState};
use utoipa::{OpenApi, ToSchema};
use uuid::Uuid;

#[derive(OpenApi)]
#[openapi(
    paths(
        list_roles::list_roles,
        create_role::create_role,
        get_role::get_role,
        role_catalog::role_catalog,
        update_role::update_role,
        delete_role::delete_role,
    ),
    components(schemas(RoleSummary, RoleWriteResponse, list_roles::RoleType))
)]
pub struct RolesHandler;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct NoParams {}

#[derive(Debug, Clone, Copy, Serialize, ToSchema, AsRefStr, EnumString)]
pub enum RoleLevel {
    Standard,
    Protected,
}

impl<'de> Deserialize<'de> for RoleLevel {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        String::deserialize(deserializer)?
            .parse()
            .map_err(serde::de::Error::custom)
    }
}

impl RoleLevel {
    async fn resolve_id(self, tx: &Transaction<'_>) -> Result<Uuid, ResponseError> {
        let (sql, values) = DbQuery::select()
            .column(Levels::LevelId)
            .from(Levels::Table)
            .and_where(Expr::col(Levels::Name).eq(self.as_ref()))
            .build_postgres(PostgresQueryBuilder);
        let row = tx
            .query_one(sql.as_str(), &values.as_params())
            .await
            .ctx("resolve role level")?;

        Ok(row.get("level_id"))
    }
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct RoleCapabilities {
    pub can_rename: bool,
    pub can_edit_permissions: bool,
    pub can_change_level: bool,
    pub can_delete: bool,
}

impl RoleCapabilities {
    fn new(actor: &Actor, role: &Role) -> Self {
        let can_edit = actor.can_start_role_edit(role);
        Self {
            can_rename: actor.allows(Action::RolesEditMetadata, Resource::Role(role)),
            can_edit_permissions: can_edit,
            can_change_level: can_edit && actor.role_edit_scope_includes_another_level(role),
            can_delete: actor.allows(Action::RolesDelete, Resource::Role(role)),
        }
    }
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct RoleSummary {
    pub role_id: Uuid,
    pub name: String,
    #[schema(required)]
    pub builtin_key: Option<BuiltinRole>,
    pub level: RoleLevel,
    #[serde(serialize_with = "serialize_utc_as_local")]
    pub last_updated: DateTime<Utc>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub users_count: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub capabilities: Option<RoleCapabilities>,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct RoleWriteResponse {
    pub role_id: Uuid,
    #[serde(serialize_with = "serialize_utc_as_local")]
    pub last_updated: DateTime<Utc>,
}

fn role_id(path: Result<Path<Uuid>, PathRejection>) -> Result<Uuid, ResponseError> {
    path.map(|Path(id)| id)
        .map_err(|_| invalid("Invalid role ID"))
}

fn invalid(title: &'static str) -> ResponseError {
    ResponseError::from_status(StatusCode::BAD_REQUEST).with_title(title)
}

fn missing() -> ResponseError {
    ResponseError::from_status(StatusCode::NOT_FOUND).with_title("Role not found")
}

async fn read_snapshot<'a>(
    client: &'a mut deadpool_postgres::Client,
    actor: &Actor,
    ids: &[Uuid],
) -> Result<
    (
        deadpool_postgres::Transaction<'a>,
        Box<AuthorizationSnapshot>,
    ),
    ResponseError,
> {
    let tx = client
        .build_transaction()
        .isolation_level(IsolationLevel::RepeatableRead)
        .read_only(true)
        .start()
        .await
        .ctx("start role read snapshot")?;

    let snapshot = user_authorization(&*tx, actor.user_id(), ids).await?;
    require(snapshot.actor(), Action::RolesView, Resource::Global)?;

    Ok((tx, snapshot))
}

fn summaries(actor: &Actor) -> SelectStatement {
    let mut query = DbQuery::select();
    query
        .columns([Roles::RoleId, Roles::BuiltinKey, Roles::LastUpdated])
        .column((Roles::Table, Roles::Name))
        .expr_as(Expr::col((Levels::Table, Levels::Name)), "level")
        .from(Roles::Table)
        .inner_join(
            Levels::Table,
            Expr::col((Roles::Table, Roles::AdministrationLevelId))
                .equals((Levels::Table, Levels::LevelId)),
        );

    let count = if require_users_view(actor).is_ok() {
        DbQuery::select()
            .expr(Func::count(Expr::col(Asterisk)))
            .from(Users::Table)
            .and_where(
                Expr::col((Users::Table, Users::RoleId)).equals((Roles::Table, Roles::RoleId)),
            )
            .to_owned()
            .into()
    } else {
        Expr::null().cast_as("bigint")
    };
    query.expr_as(count, "users_count");
    query
}

fn summary(row: &Row) -> Result<RoleSummary, ResponseError> {
    let key: Option<String> = row.get("builtin_key");

    Ok(RoleSummary {
        role_id: row.get("role_id"),
        name: row.get("name"),
        builtin_key: key
            .map(|s| serde_json::from_value(s.into()))
            .transpose()
            .ctx("read builtin role identity")?,
        level: row.get::<_, &str>("level").parse().ctx("read role level")?,
        last_updated: row.get("last_updated"),
        users_count: row.get("users_count"),
        capabilities: None,
    })
}

fn body<T>(payload: Result<Json<T>, JsonRejection>) -> Result<T, ResponseError> {
    payload
        .map(|Json(value)| value)
        .map_err(|err| match err.status() {
            StatusCode::UNSUPPORTED_MEDIA_TYPE => {
                ResponseError::from_status(err.status()).with_title("Expected application/json")
            }
            StatusCode::PAYLOAD_TOO_LARGE => {
                ResponseError::from_status(err.status()).with_title("Role request too large")
            }
            _ => invalid("Invalid role request"),
        })
}

fn name(value: &str) -> Result<&str, ResponseError> {
    let value = value.trim();

    if value.is_empty() || value.contains('\0') {
        return Err(invalid("Invalid role name"));
    }

    Ok(value)
}

fn forbidden() -> ResponseError {
    ResponseError::from_status(StatusCode::FORBIDDEN).with_title("Forbidden")
}

async fn lock_role_write(
    tx: &Transaction<'_>,
    session: &VerifiedSession,
    actions: &[Action],
    target: Option<Uuid>,
) -> Result<Box<AuthorizationSnapshot>, ResponseError> {
    lock_account_write(
        tx,
        session.user_id,
        session.user_id,
        AccountWriteLock::RoleDefinition,
    )
    .await?;
    let snapshot = account_write_authorization(tx, session, target.as_slice()).await?;

    // Check every requested action before disclosing a missing role ID.
    let grants = &snapshot.actor().role().definition().permissions;
    if !actions
        .iter()
        .all(|action| grants.iter().any(|grant| grant.action == *action))
    {
        return Err(forbidden());
    }

    Ok(snapshot)
}

async fn insert_grants(
    tx: &Transaction<'_>,
    id: Uuid,
    grants: &[Grant],
) -> Result<(), ResponseError> {
    if grants.is_empty() {
        return Ok(());
    }

    let mut query = DbQuery::insert();
    query.into_table(RolePermissions::Table).columns([
        RolePermissions::RoleId,
        RolePermissions::Action,
        RolePermissions::Scope,
    ]);

    for grant in grants {
        let scope = serde_json::to_value(&grant.scope).ctx("encode grant scope")?;
        query
            .values([id.into(), grant.action.as_str().into(), scope.into()])
            .ctx("build role grants")?;
    }

    let (sql, values) = query.build_postgres(PostgresQueryBuilder);
    tx.execute(sql.as_str(), &values.as_params())
        .await
        .ctx("store role grants")?;

    Ok(())
}

fn saved(
    result: Result<tokio_postgres::Row, tokio_postgres::Error>,
) -> Result<DateTime<Utc>, ResponseError> {
    match result {
        Err(e) if e.code() == Some(&SqlState::UNIQUE_VIOLATION) => {
            Err(ResponseError::from_status(StatusCode::CONFLICT)
                .with_title("Role name already exists"))
        }
        other => Ok(other.ctx("save role")?.get("last_updated")),
    }
}
