// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

pub mod assign_user_role;
pub mod create_user;
pub mod delete_user;
pub mod get_user;
pub mod get_user_summary;
pub mod list_users;
pub mod unlink_sso;
pub mod update_user;

pub use assign_user_role::assign_user_role;
pub use create_user::create_user;
pub use delete_user::delete_user;
pub use get_user::get_user;
use get_user::{GetUserResponse, UserCapabilities};
pub use get_user_summary::get_user_summary;
pub use list_users::{UserOrderBy, list_users};
pub use unlink_sso::unlink_sso;
pub use update_user::update_user;

use crate::authorization::{require, require_sso_identity};
use crate::error::ApiResultExt;
use crate::jwt::VerifiedSession;
use crate::response::ResponseError;
use axum::http::StatusCode;
use chrono::{DateTime, Utc};
use patrolli::authz::{Action, Actor, Resource, Role, UserTarget};
use patrolli::db::authz::{AccountAuthorization, AuthorizationSnapshot, load_authorization};
use patrolli::db::models::serialize_utc_as_local;
use patrolli::db::schema::{AdmStatus, Roles, Users};
use sea_query::{Expr, ExprTrait, PostgresQueryBuilder, Query};
use sea_query_postgres::PostgresBinder;
use serde::{Deserialize, Deserializer, Serialize};
use std::collections::BTreeMap;
use utoipa::{OpenApi, ToSchema};
use uuid::Uuid;

const DEFAULT_USER_ROLE_BUILTIN_KEY: &str = "member";

/// `OidcSubject` is read only to fill `sso_linked`; the value itself is never returned.
const USER_COLUMNS: [Users; 9] = [
    Users::UserId,
    Users::RoleId,
    Users::Username,
    Users::DisplayName,
    Users::Email,
    Users::AdmStatus,
    Users::AllowSso,
    Users::OidcSubject,
    Users::LastUpdated,
];

#[derive(OpenApi)]
#[openapi(
    paths(
        assign_user_role::assign_user_role,
        list_users::list_users,
        create_user::create_user,
        get_user::get_user,
        get_user_summary::get_user_summary,
        update_user::update_user,
        delete_user::delete_user,
        unlink_sso::unlink_sso,
    ),
    components(schemas(UserOrderBy))
)]
pub struct UsersHandler;

#[derive(Debug, Clone)]
pub struct User {
    pub user_id: uuid::Uuid,
    pub role_id: uuid::Uuid,
    pub username: String,
    pub display_name: Option<String>,
    pub email: Option<String>,
    pub adm_status: AdmStatus,
    pub allow_sso: bool,
    pub sso_linked: bool,
    pub last_updated: DateTime<Utc>,
}

fn row_to_user(row: &tokio_postgres::Row) -> anyhow::Result<User> {
    let adm_status: i16 = row.try_get("adm_status")?;

    Ok(User {
        user_id: row.try_get("user_id")?,
        role_id: row.try_get("role_id")?,
        username: row.try_get("username")?,
        display_name: row.try_get("display_name")?,
        email: row.try_get("email")?,
        adm_status: adm_status
            .try_into()
            .map_err(|_| anyhow::anyhow!("unknown adm_status: {adm_status}"))?,
        allow_sso: row.try_get("allow_sso")?,
        sso_linked: row.try_get::<_, Option<String>>("oidc_subject")?.is_some(),
        last_updated: row.try_get("last_updated")?,
    })
}

// Requires AccountWriteLock::Removal, held until commit; check only after authorization.
async fn protect_last_enabled_superadmin(
    tx: &tokio_postgres::Transaction<'_>,
    user_id: uuid::Uuid,
) -> Result<(), ResponseError> {
    let (sql, values) = Query::select()
        .column((Users::Table, Users::UserId))
        .from(Users::Table)
        .inner_join(
            Roles::Table,
            Expr::col((Roles::Table, Roles::RoleId)).equals((Users::Table, Users::RoleId)),
        )
        .and_where(Expr::col((Users::Table, Users::AdmStatus)).eq(AdmStatus::Enabled as i16))
        .and_where(Expr::col((Roles::Table, Roles::BuiltinKey)).eq("superadmin"))
        .and_where(Expr::col((Users::Table, Users::PasswordHash)).is_not_null())
        .limit(2)
        .build_postgres(PostgresQueryBuilder);
    let recovery_accounts = tx
        .query(&sql, &values.as_params())
        .await
        .ctx("list enabled superadmins with local passwords")?;
    if recovery_accounts.len() == 1 && recovery_accounts[0].get::<_, uuid::Uuid>(0) == user_id {
        return Err(ResponseError::from_status(StatusCode::CONFLICT)
            .with_title("Last enabled Superadmin")
            .with_detail(
                "At least one enabled user with the builtin Superadmin role and a local password must remain.",
            ));
    }
    Ok(())
}

pub(crate) async fn hash_password(
    client: &impl tokio_postgres::GenericClient,
    password: &str,
) -> Result<String, ResponseError> {
    let (sql, values) = Query::select()
        .expr(Expr::cust_with_values(
            "crypt($1, gen_salt('bf', 12))",
            [password],
        ))
        .build_postgres(PostgresQueryBuilder);
    Ok(client
        .query_one(&sql, &values.as_params())
        .await
        .ctx("hash password")?
        .get(0))
}

fn not_found(user_id: uuid::Uuid) -> ResponseError {
    ResponseError::from_status(StatusCode::NOT_FOUND)
        .with_title("User not found")
        .with_detail(format!("No user found for user_id: {}", user_id))
}

/// The outer email option distinguishes a hidden key from an authorized SQL NULL.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct UserResponse {
    pub user_id: uuid::Uuid,
    pub username: String,
    pub display_name: Option<String>,
    pub role_id: uuid::Uuid,
    pub role_name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub email: Option<Option<String>>,
    #[schema(value_type = i16)]
    pub adm_status: AdmStatus,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub allow_sso: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub sso_linked: Option<bool>,
    #[serde(serialize_with = "serialize_utc_as_local")]
    pub last_updated: DateTime<Utc>,
}

pub(crate) fn require_users_view(actor: &Actor) -> Result<(), ResponseError> {
    require(
        actor,
        Action::UsersView,
        Resource::User(UserTarget {
            user_id: actor.user_id(),
            role: actor.role(),
        }),
    )
}

pub(crate) async fn user_authorization(
    client: &impl tokio_postgres::GenericClient,
    actor_id: uuid::Uuid,
    role_ids: &[uuid::Uuid],
) -> Result<Box<AuthorizationSnapshot>, ResponseError> {
    match load_authorization(client, actor_id, role_ids)
        .await
        .ctx("load user permissions")?
    {
        AccountAuthorization::Enabled(snapshot) => Ok(snapshot),
        _ => Err(ResponseError::from_status(StatusCode::FORBIDDEN)
            .with_title("Forbidden")
            .with_detail("The current account is not enabled.")),
    }
}

pub(crate) async fn account_write_authorization(
    tx: &tokio_postgres::Transaction<'_>,
    session: &VerifiedSession,
    role_ids: &[uuid::Uuid],
) -> Result<Box<AuthorizationSnapshot>, ResponseError> {
    let snapshot = user_authorization(tx, session.user_id, role_ids).await?;
    require_sso_identity(
        session.oidc_subject.as_deref(),
        snapshot.allow_sso,
        snapshot.oidc_subject.as_deref(),
    )?;
    Ok(snapshot)
}

async fn user_write_response(
    client: &impl tokio_postgres::GenericClient,
    snapshot: &AuthorizationSnapshot,
    user: User,
) -> Result<UserResponse, ResponseError> {
    let mut responses = user_responses(client, snapshot, vec![user], false).await?;
    Ok(responses.remove(0).user)
}

async fn user_responses(
    client: &impl tokio_postgres::GenericClient,
    snapshot: &AuthorizationSnapshot,
    users: Vec<User>,
    include_capabilities: bool,
) -> Result<Vec<GetUserResponse>, ResponseError> {
    if users.is_empty() {
        return Ok(Vec::new());
    }

    let role_ids: Vec<_> = users.iter().map(|user| user.role_id).collect();
    let (sql, values) = Query::select()
        .columns([Roles::RoleId, Roles::Name])
        .from(Roles::Table)
        .and_where(Expr::col(Roles::RoleId).is_in(role_ids))
        .build_postgres(PostgresQueryBuilder);
    let names: BTreeMap<uuid::Uuid, String> = client
        .query(&sql, &values.as_params())
        .await
        .ctx("query user role labels")?
        .iter()
        .map(|row| (row.get(0), row.get(1)))
        .collect();
    users
        .into_iter()
        .map(|user| {
            let actor = snapshot.actor();
            let target = user.target(snapshot)?;
            let view_email = actor.allows(Action::UsersViewEmail, Resource::User(target));
            let view_sso = actor.allows(Action::UsersViewSso, Resource::User(target));
            let user = UserResponse {
                user_id: user.user_id,
                username: user.username,
                display_name: user.display_name,
                role_id: user.role_id,
                role_name: names
                    .get(&user.role_id)
                    .cloned()
                    .ok_or_else(|| anyhow::anyhow!("user role label is missing"))
                    .ctx("resolve user role label")?,
                email: view_email.then_some(user.email),
                adm_status: user.adm_status,
                allow_sso: view_sso.then_some(user.allow_sso),
                sso_linked: view_sso.then_some(user.sso_linked),
                last_updated: user.last_updated,
            };
            Ok(GetUserResponse {
                user,
                capabilities: include_capabilities.then(|| UserCapabilities::new(actor, target)),
            })
        })
        .collect()
}

#[derive(Clone, Copy)]
pub(crate) enum AccountWriteLock {
    Ordinary,
    Removal,
    RoleDefinition,
}

/// First transaction SQL. Never upgrade the table mode. All account and future
/// role-definition writers must follow users table -> UUID rows -> definitions.
pub(crate) async fn lock_account_write(
    tx: &tokio_postgres::Transaction<'_>,
    actor_id: uuid::Uuid,
    target_id: uuid::Uuid,
    mode: AccountWriteLock,
) -> Result<(), ResponseError> {
    tx.batch_execute(match mode {
        AccountWriteLock::Ordinary => "LOCK TABLE users IN ROW EXCLUSIVE MODE",
        AccountWriteLock::Removal | AccountWriteLock::RoleDefinition => {
            "LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE"
        }
    })
    .await
    .ctx("lock account table")?;
    let (sql, values) = Query::select()
        .column(Users::UserId)
        .from(Users::Table)
        .and_where(Expr::col(Users::UserId).is_in([actor_id, target_id]))
        .order_by(Users::UserId, sea_query::Order::Asc)
        .lock(sea_query::LockType::Update)
        .build_postgres(PostgresQueryBuilder);
    tx.query(&sql, &values.as_params())
        .await
        .ctx("lock account rows")?;
    tx.batch_execute(match mode {
        AccountWriteLock::RoleDefinition => "LOCK TABLE administration_levels IN SHARE MODE; LOCK TABLE roles, role_permissions IN SHARE ROW EXCLUSIVE MODE",
        _ => "LOCK TABLE administration_levels IN SHARE MODE; LOCK TABLE roles, role_permissions IN SHARE MODE",
    })
        .await.ctx("lock authorization definitions")?;
    Ok(())
}

pub(crate) async fn read_user(
    client: &impl tokio_postgres::GenericClient,
    user_id: uuid::Uuid,
) -> Result<User, ResponseError> {
    let (sql, values) = Query::select()
        .columns(USER_COLUMNS)
        .from(Users::Table)
        .and_where(Expr::col(Users::UserId).eq(user_id))
        .build_postgres(PostgresQueryBuilder);
    let row = client
        .query_opt(&sql, &values.as_params())
        .await
        .ctx("query user")?
        .ok_or_else(|| not_found(user_id))?;
    row_to_user(&row).ctx("parse user")
}

impl User {
    pub(crate) fn target<'a>(
        &self,
        snapshot: &'a AuthorizationSnapshot,
    ) -> Result<UserTarget<'a>, ResponseError> {
        Ok(UserTarget {
            user_id: self.user_id,
            role: snapshot
                .role(self.role_id)
                .ok_or_else(|| anyhow::anyhow!("user role is missing"))
                .ctx("resolve user role")?,
        })
    }
}

fn forbidden() -> ResponseError {
    ResponseError::from_status(StatusCode::FORBIDDEN)
        .with_title("Forbidden")
        .with_detail("You do not have permission to perform this action.")
}

fn require_create(
    snapshot: &AuthorizationSnapshot,
    role_id: uuid::Uuid,
) -> Result<(), ResponseError> {
    let role = destination_role(snapshot, role_id)?;
    if snapshot.actor().can_create_user(role) {
        Ok(())
    } else {
        Err(forbidden())
    }
}

async fn default_role_id(
    client: &impl tokio_postgres::GenericClient,
) -> Result<uuid::Uuid, ResponseError> {
    let (sql, values) = Query::select()
        .column(Roles::RoleId)
        .from(Roles::Table)
        .and_where(Expr::col(Roles::BuiltinKey).eq(DEFAULT_USER_ROLE_BUILTIN_KEY))
        .build_postgres(PostgresQueryBuilder);
    Ok(client
        .query_one(&sql, &values.as_params())
        .await
        .ctx("query default user role")?
        .get(0))
}

fn deserialize_present<'de, D, T>(deserializer: D) -> Result<Option<Option<T>>, D::Error>
where
    D: Deserializer<'de>,
    T: Deserialize<'de>,
{
    Option::<T>::deserialize(deserializer).map(Some)
}

fn destination_role(
    snapshot: &AuthorizationSnapshot,
    role_id: Uuid,
) -> Result<&Role, ResponseError> {
    snapshot.role(role_id).ok_or_else(|| {
        ResponseError::from_status(StatusCode::NOT_FOUND)
            .with_title("Role not found")
            .with_detail("The destination role does not exist.")
    })
}
