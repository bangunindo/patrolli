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
    require_sso_identity(
        oidc_subject,
        snapshot.allow_sso,
        snapshot.oidc_subject.as_deref(),
    )?;
    let user = AuthUser {
        user_id,
        username: snapshot.username.clone(),
    };
    Ok((user, snapshot.actor().clone()))
}

pub(crate) fn require_sso_identity(
    session_subject: Option<&str>,
    allow_sso: bool,
    linked_subject: Option<&str>,
) -> Result<(), ResponseError> {
    if let Some(subject) = session_subject {
        if !allow_sso {
            return Err(ResponseError::from_status(StatusCode::FORBIDDEN)
                .with_title("Forbidden")
                .with_detail("SSO is disabled for this account."));
        }
        if linked_subject != Some(subject) {
            return Err(account_not_found());
        }
    }
    Ok(())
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

#[cfg(test)]
mod tests {
    use crate::authorization::require_sso_identity;
    use axum::http::StatusCode;

    #[test]
    fn sso_identity_must_still_be_enabled_and_linked() {
        let subject = Some("original");
        assert!(require_sso_identity(subject, true, subject).is_ok());
        assert!(require_sso_identity(None, false, None).is_ok());
        assert_eq!(
            require_sso_identity(subject, false, subject)
                .unwrap_err()
                .status_code,
            StatusCode::FORBIDDEN
        );
        for linked_subject in [None, Some("replacement")] {
            assert_eq!(
                require_sso_identity(subject, true, linked_subject)
                    .unwrap_err()
                    .status_code,
                StatusCode::UNAUTHORIZED
            );
        }
    }
}
