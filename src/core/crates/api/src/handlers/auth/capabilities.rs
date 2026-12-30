// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use crate::handlers::auth::change_password::require_change_own_password;
use crate::handlers::users::require_users_view;
use crate::jwt::VerifiedSession;
use crate::response::{ResponseData, ResponseError};
use axum::{Extension, http::StatusCode};
use patrolli::authz::{Action, Actor, Resource};
use serde::Serialize;
use utoipa::ToSchema;

#[derive(Debug, Serialize, ToSchema)]
pub struct AccountCapabilities {
    pub can_change_password: bool,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct UsersCapabilities {
    pub can_view: bool,
    pub can_create: bool,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct RolesCapabilities {
    pub can_view: bool,
    pub can_create: bool,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct CapabilitiesResponse {
    pub account: AccountCapabilities,
    pub users: UsersCapabilities,
    pub roles: RolesCapabilities,
}

/// Get the signed-in account's capabilities in this cluster
///
/// These flags describe which actions to offer. The write endpoints still
/// check the submitted values and the caller's current permissions.
#[utoipa::path(
    get,
    path = "/capabilities",
    responses(
        (status = 200, description = "Current account capabilities", body = ResponseData<CapabilitiesResponse>),
        (status = 401, description = "Unauthorized", body = ResponseError),
        (status = 403, description = "Account or SSO sign-in disabled", body = ResponseError),
        (status = 500, description = "Internal server error", body = ResponseError)
    ),
    tag = "auth",
    security(
        ("bearerAuth" = [])
    )
)]
pub async fn capabilities(
    Extension(actor): Extension<Actor>,
    Extension(session): Extension<VerifiedSession>,
) -> ResponseData<CapabilitiesResponse> {
    ResponseData::from_status(StatusCode::OK).with_data(CapabilitiesResponse {
        account: AccountCapabilities {
            can_change_password: session.has_local_password
                && require_change_own_password(&actor).is_ok(),
        },
        users: UsersCapabilities {
            can_view: require_users_view(&actor).is_ok(),
            can_create: actor.can_start_user_creation(),
        },
        roles: RolesCapabilities {
            can_view: actor.allows(Action::RolesView, Resource::Global),
            can_create: actor.can_start_role_creation(),
        },
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use patrolli::authz::{
        AdministrationLevels, Grant, LevelDefinition, Role, RoleDefinition, Scope,
    };
    use uuid::Uuid;

    #[tokio::test]
    async fn sso_session_can_change_an_existing_local_password_only() {
        let level_id = Uuid::now_v7();
        let levels = AdministrationLevels::new([LevelDefinition {
            level_id,
            sort_order: 0,
        }])
        .unwrap();
        let role = Role::validate(
            RoleDefinition {
                role_id: Uuid::now_v7(),
                builtin_key: None,
                administration_level_id: level_id,
                permissions: vec![Grant {
                    action: Action::UsersChangeOwnPassword,
                    scope: Scope::SelfOnly,
                }],
            },
            &levels,
        )
        .unwrap();
        let actor = Actor::new(Uuid::now_v7(), true, role).unwrap();

        for has_local_password in [false, true] {
            let session = VerifiedSession {
                user_id: actor.user_id(),
                has_local_password,
                expires_at: u64::MAX,
                oidc_subject: Some("sso-subject".into()),
            };
            let response = capabilities(Extension(actor.clone()), Extension(session)).await;
            assert_eq!(
                response.data.unwrap().account.can_change_password,
                has_local_password
            );
        }
    }
}
