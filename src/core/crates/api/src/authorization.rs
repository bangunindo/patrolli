// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use axum::http::StatusCode;
use patrolli::authz::{Action, Actor, Resource};
use patrolli::db::Pool;
use patrolli::db::authz::{AccountAuthorization, load_authorization};
use uuid::Uuid;

use crate::error::ApiResultExt;
use crate::jwt::AuthUser;
use crate::response::ResponseError;

/// A request snapshot, not authority frozen until the handler's transaction commits.
pub(crate) async fn load_request_authorization(
    pool: &Pool,
    user_id: Uuid,
    oidc_subject: Option<&str>,
) -> Result<(AuthUser, Actor), ResponseError> {
    let client = pool.get().await.ctx("get database connection")?;
    // Deadpool's GenericClient does not expose the one-exchange typed query API.
    let connection: &tokio_postgres::Client = &client;
    let snapshot = match load_authorization(connection, user_id, &[])
        .await
        .ctx("load request permissions")?
    {
        AccountAuthorization::NotFound => return Err(account_not_found()),
        AccountAuthorization::Disabled => {
            return Err(ResponseError::from_status(StatusCode::FORBIDDEN)
                .with_title("Forbidden")
                .with_detail("This account is disabled."));
        }
        AccountAuthorization::Enabled(snapshot) => snapshot,
    };
    if let Some(subject) = oidc_subject {
        if !snapshot.allow_sso {
            return Err(ResponseError::from_status(StatusCode::FORBIDDEN)
                .with_title("Forbidden")
                .with_detail("SSO is disabled for this account."));
        }
        if snapshot.oidc_subject.as_deref() != Some(subject) {
            return Err(account_not_found());
        }
    }
    let user = AuthUser {
        user_id,
        username: snapshot.username.clone(),
    };
    Ok((user, snapshot.actor().clone()))
}

pub(crate) fn require(
    actor: &Actor,
    action: Action,
    resource: Resource<'_>,
) -> Result<(), ResponseError> {
    if actor.allows(action, resource) {
        Ok(())
    } else {
        Err(ResponseError::from_status(StatusCode::FORBIDDEN)
            .with_title("Forbidden")
            .with_detail("You do not have permission to perform this action."))
    }
}

fn account_not_found() -> ResponseError {
    ResponseError::from_status(StatusCode::UNAUTHORIZED)
        .with_title("Unauthorized")
        .with_detail("No Patrolli account exists for this login.")
}
