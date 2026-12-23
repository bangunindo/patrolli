// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

pub mod get_role;
pub mod list_roles;
pub mod role_catalog;

pub use get_role::get_role;
pub use list_roles::list_roles;
pub use role_catalog::role_catalog;

use crate::authorization::require;
use crate::error::ApiResultExt;
use crate::handlers::users::{require_users_view, user_authorization};
use crate::response::ResponseError;
use axum::extract::{Path, rejection::PathRejection};
use axum::http::StatusCode;
use chrono::{DateTime, Utc};
use patrolli::authz::{Action, Actor, BuiltinRole, Resource};
use patrolli::db::authz::AuthorizationSnapshot;
use patrolli::db::models::serialize_utc_as_local;
use patrolli::db::schema::{AdministrationLevels as Levels, Roles, Users};
use sea_query::{Asterisk, Expr, ExprTrait, Func, Query as DbQuery, SelectStatement};
use serde::{Deserialize, Serialize};
use strum_macros::EnumString;
use tokio_postgres::{IsolationLevel, Row};
use utoipa::{OpenApi, ToSchema};
use uuid::Uuid;

#[derive(OpenApi)]
#[openapi(
    paths(list_roles::list_roles, get_role::get_role, role_catalog::role_catalog),
    components(schemas(RoleSummary))
)]
pub struct RolesHandler;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct NoParams {}

#[derive(Debug, Clone, Copy, Serialize, ToSchema, EnumString)]
pub enum RoleLevel {
    Standard,
    Protected,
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
    })
}
