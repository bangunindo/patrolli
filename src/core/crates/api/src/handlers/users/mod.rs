// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

pub mod create_user;
pub mod delete_user;
pub mod get_user;
pub mod get_user_summary;
pub mod list_users;
pub mod unlink_sso;
pub mod update_user;

pub use create_user::create_user;
pub use delete_user::delete_user;
pub use get_user::get_user;
pub use get_user_summary::get_user_summary;
pub use list_users::{UserOrderBy, list_users};
pub use unlink_sso::unlink_sso;
pub use update_user::update_user;

use crate::error::ApiResultExt;
use crate::response::ResponseError;
use axum::http::StatusCode;
use chrono::{DateTime, Utc};
use patrolli::db::schema::{AdmStatus, Roles, Users};
use sea_query::{Expr, ExprTrait, PostgresQueryBuilder, Query};
use sea_query_postgres::PostgresBinder;
use utoipa::OpenApi;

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

// Call before any other transaction SQL and keep the lock through deletion, disabling, or demotion.
async fn protect_last_enabled_superadmin(
    tx: &tokio_postgres::Transaction<'_>,
    user_id: uuid::Uuid,
) -> Result<(), ResponseError> {
    tx.batch_execute("LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE")
        .await
        .ctx("lock users")?;
    let (sql, values) = Query::select()
        .column((Users::Table, Users::UserId))
        .from(Users::Table)
        .inner_join(
            Roles::Table,
            Expr::col((Roles::Table, Roles::RoleId)).equals((Users::Table, Users::RoleId)),
        )
        .and_where(Expr::col((Users::Table, Users::AdmStatus)).eq(AdmStatus::Enabled as i16))
        .and_where(Expr::col((Roles::Table, Roles::BuiltinKey)).eq("superadmin"))
        .limit(2)
        .build_postgres(PostgresQueryBuilder);
    let enabled = tx
        .query(&sql, &values.as_params())
        .await
        .ctx("list enabled superadmins")?;
    if enabled.len() == 1 && enabled[0].get::<_, uuid::Uuid>(0) == user_id {
        return Err(ResponseError::from_status(StatusCode::CONFLICT)
            .with_title("Last enabled Superadmin")
            .with_detail(
                "At least one enabled user with the builtin Superadmin role must remain.",
            ));
    }
    Ok(())
}

fn hash_password(password: String) -> Expr {
    Expr::cust_with_values("crypt($1, gen_salt('bf', 12))", [password])
}

fn not_found(user_id: uuid::Uuid) -> ResponseError {
    ResponseError::from_status(StatusCode::NOT_FOUND)
        .with_title("User not found")
        .with_detail(format!("No user found for user_id: {}", user_id))
}

/// The outer email option distinguishes a hidden key from an authorized SQL NULL.
#[derive(Debug, Clone, serde::Serialize, utoipa::ToSchema)]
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
    #[serde(serialize_with = "patrolli::db::models::serialize_utc_as_local")]
    pub last_updated: DateTime<Utc>,
}

fn require_users_view(actor: &patrolli::authz::Actor) -> Result<(), ResponseError> {
    crate::authorization::require(
        actor,
        patrolli::authz::Action::UsersView,
        patrolli::authz::Resource::User(patrolli::authz::UserTarget {
            user_id: actor.user_id(),
            role: actor.role(),
        }),
    )
}

async fn user_authorization(
    client: &impl tokio_postgres::GenericClient,
    actor_id: uuid::Uuid,
    role_ids: &[uuid::Uuid],
) -> Result<Box<patrolli::db::authz::AuthorizationSnapshot>, ResponseError> {
    use patrolli::db::authz::{AccountAuthorization, load_authorization};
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

async fn user_responses(
    client: &impl tokio_postgres::GenericClient,
    snapshot: &patrolli::db::authz::AuthorizationSnapshot,
    users: Vec<User>,
) -> Result<Vec<UserResponse>, ResponseError> {
    use patrolli::authz::{Action, Resource, UserTarget};
    let role_ids: Vec<_> = users.iter().map(|user| user.role_id).collect();
    let (sql, values) = Query::select()
        .columns([Roles::RoleId, Roles::Name])
        .from(Roles::Table)
        .and_where(Expr::col(Roles::RoleId).is_in(role_ids))
        .build_postgres(PostgresQueryBuilder);
    let names: std::collections::BTreeMap<uuid::Uuid, String> = client
        .query(&sql, &values.as_params())
        .await
        .ctx("query user role labels")?
        .iter()
        .map(|row| (row.get(0), row.get(1)))
        .collect();
    users
        .into_iter()
        .map(|user| {
            let role = snapshot
                .role(user.role_id)
                .ok_or_else(|| anyhow::anyhow!("user role is missing"))
                .ctx("resolve user role")?;
            let target = Resource::User(UserTarget {
                user_id: user.user_id,
                role,
            });
            let actor = snapshot.actor();
            let view_email = actor.allows(Action::UsersViewEmail, target);
            let view_sso = actor.allows(Action::UsersViewSso, target);
            Ok(UserResponse {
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
            })
        })
        .collect()
}
