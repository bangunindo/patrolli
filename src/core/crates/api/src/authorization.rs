// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use axum::http::StatusCode;
use patrolli::authz::{Action, Actor, Resource};
use patrolli::db::Pool;
use patrolli::db::authz::load_authorization;
use patrolli::db::schema::{AdmStatus, Users};
use sea_query::{Expr, ExprTrait, PostgresQueryBuilder, Query};
use sea_query_postgres::PostgresBinder;
use tokio_postgres::IsolationLevel;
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
    let mut client = pool.get().await.ctx("get database connection")?;
    let tx = client
        .build_transaction()
        .isolation_level(IsolationLevel::RepeatableRead)
        .read_only(true)
        .start()
        .await
        .ctx("start authorization snapshot")?;
    let (sql, values) = Query::select()
        .columns([
            Users::Username,
            Users::AdmStatus,
            Users::AllowSso,
            Users::OidcSubject,
        ])
        .from(Users::Table)
        .and_where(Expr::col(Users::UserId).eq(user_id))
        .build_postgres(PostgresQueryBuilder);
    let row = tx
        .query_opt(&sql, &values.as_params())
        .await
        .ctx("load current account")?
        .ok_or_else(account_not_found)?;
    let status: i16 = row.try_get("adm_status").ctx("read account status")?;
    if status != AdmStatus::Enabled as i16 {
        return Err(ResponseError::from_status(StatusCode::FORBIDDEN)
            .with_title("Forbidden")
            .with_detail("This account is disabled."));
    }
    if let Some(subject) = oidc_subject {
        let allow_sso: bool = row.try_get("allow_sso").ctx("read sso eligibility")?;
        if !allow_sso {
            return Err(ResponseError::from_status(StatusCode::FORBIDDEN)
                .with_title("Forbidden")
                .with_detail("SSO is disabled for this account."));
        }
        let current_subject: Option<String> =
            row.try_get("oidc_subject").ctx("read sso subject")?;
        if current_subject.as_deref() != Some(subject) {
            return Err(account_not_found());
        }
    }
    let user = AuthUser {
        user_id,
        username: row.try_get("username").ctx("read current username")?,
    };
    let snapshot = load_authorization(&tx, user_id, &[])
        .await
        .ctx("load request permissions")?
        .ok_or_else(account_not_found)?;
    tx.commit().await.ctx("finish authorization snapshot")?;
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
