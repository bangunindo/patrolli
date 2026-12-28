// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

//! Cluster-local authorization policy. Inputs must describe current facts from
//! the same cluster database. This module neither authenticates tokens nor locks
//! database rows; write callers must keep authority stable until their commit.

mod permissions;
mod scope;

pub use permissions::{Action, ScopeKind};
pub use scope::{AdministrationLevels, LevelDefinition, LevelScope, Scope};

use std::collections::BTreeMap;

use permissions::TargetKind;
use scope::ResolvedScope;
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;
use uuid::Uuid;

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("invalid or duplicate administration levels")]
    InvalidLevels,
    #[error("administration level {0} does not exist")]
    MissingLevel(Uuid),
    #[error("unsupported scope for {0:?}")]
    InvalidScope(Action),
    #[error("duplicate grant for {0:?}")]
    DuplicateGrant(Action),
    #[error("account is disabled")]
    DisabledAccount,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "lowercase")]
pub enum BuiltinRole {
    Member,
    Operator,
    Admin,
    Superadmin,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct Grant {
    pub action: Action,
    pub scope: Scope,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RoleDefinition {
    pub role_id: Uuid,
    pub builtin_key: Option<BuiltinRole>,
    pub administration_level_id: Uuid,
    pub permissions: Vec<Grant>,
}

#[derive(Debug, Clone)]
pub struct Role {
    definition: RoleDefinition,
    position: i32,
    grants: BTreeMap<Action, ResolvedScope>,
    levels: AdministrationLevels,
}

impl Role {
    pub fn validate(
        definition: RoleDefinition,
        levels: &AdministrationLevels,
    ) -> Result<Self, Error> {
        let position = levels.position(definition.administration_level_id)?;
        let mut grants = BTreeMap::new();
        for grant in &definition.permissions {
            if !grant.action.accepts(&grant.scope) {
                return Err(Error::InvalidScope(grant.action));
            }
            let scope = ResolvedScope::resolve(&grant.scope, position);
            if grants.insert(grant.action, scope).is_some() {
                return Err(Error::DuplicateGrant(grant.action));
            }
        }
        Ok(Self {
            definition,
            position,
            grants,
            levels: levels.clone(),
        })
    }

    pub fn definition(&self) -> &RoleDefinition {
        &self.definition
    }

    pub fn role_id(&self) -> Uuid {
        self.definition.role_id
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "lowercase")]
pub enum PipelineRole {
    Editor,
    Viewer,
}

impl PipelineRole {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Editor => "editor",
            Self::Viewer => "viewer",
        }
    }
}

/// The invitation, if present, must belong to this caller on this pipeline.
/// Ownership is separate from an invitation and never inferred from a role name.
#[derive(Debug, Clone, Copy)]
pub struct PipelineAccess {
    pub owner_user_id: Option<Uuid>,
    pub invitation: Option<PipelineRole>,
}

#[derive(Debug, Clone, Copy)]
pub struct UserTarget<'a> {
    pub user_id: Uuid,
    pub role: &'a Role,
}

#[derive(Debug, Clone, Copy)]
pub enum Resource<'a> {
    /// Applies within the current cluster without individual target facts.
    Global,
    User(UserTarget<'a>),
    Role(&'a Role),
    Pipeline(PipelineAccess),
}

impl Resource<'_> {
    fn kind(self) -> TargetKind {
        match self {
            Self::Global => TargetKind::Global,
            Self::User(_) => TargetKind::User,
            Self::Role(_) => TargetKind::Role,
            Self::Pipeline(_) => TargetKind::Pipeline,
        }
    }
}

#[derive(Debug, Clone)]
pub struct Actor {
    user_id: Uuid,
    role: Role,
}

impl Actor {
    pub fn new(user_id: Uuid, enabled: bool, role: Role) -> Result<Self, Error> {
        if !enabled {
            return Err(Error::DisabledAccount);
        }
        Ok(Self { user_id, role })
    }

    pub fn user_id(&self) -> Uuid {
        self.user_id
    }

    pub fn role(&self) -> &Role {
        &self.role
    }

    /// Composite operations have dedicated methods so this cannot skip their
    /// delegation or combined-action requirements. Resource-field checks and
    /// lifecycle safeguards still belong to the calling operation.
    pub fn allows(&self, action: Action, resource: Resource<'_>) -> bool {
        !action.needs_composite_check() && self.has(action, resource)
    }

    fn compatible(&self, role: &Role) -> bool {
        self.role.levels == role.levels
    }

    fn has(&self, action: Action, resource: Resource<'_>) -> bool {
        if action.target_kind() != resource.kind() {
            return false;
        }
        match resource {
            Resource::User(target) if !self.compatible(target.role) => return false,
            Resource::Role(role) if !self.compatible(role) => return false,
            Resource::Role(role)
                if matches!(action, Action::RolesEditMetadata | Action::RolesDelete)
                    && role.definition.builtin_key.is_some() =>
            {
                return false;
            }
            Resource::Role(role)
                if action == Action::RolesDelete && !self.covers_permissions(role) =>
            {
                return false;
            }
            Resource::Pipeline(access) if pipeline_grants(self.user_id, access, action) => {
                return true;
            }
            _ => {}
        }
        let Some(scope) = self.role.grants.get(&action) else {
            return false;
        };
        match (scope, resource) {
            (ResolvedScope::All, _) => true,
            (ResolvedScope::SelfOnly, Resource::User(target)) => target.user_id == self.user_id,
            (ResolvedScope::Level(bound), Resource::User(target)) => {
                bound.matches(target.role.position)
            }
            (ResolvedScope::Level(bound), Resource::Role(role)) => bound.matches(role.position),
            _ => false,
        }
    }

    fn covers_permissions(&self, destination: &Role) -> bool {
        self.compatible(destination)
            && destination.grants.iter().all(|(action, requested)| {
                self.role
                    .grants
                    .get(action)
                    .is_some_and(|held| held.contains(*requested))
            })
    }

    /// Changing how an account signs in can hand over its authority, so the
    /// caller must cover the target's current grants as well as its level.
    pub fn can_change_sign_in(&self, action: Action, target: UserTarget<'_>) -> bool {
        self.allows(action, Resource::User(target)) && self.covers_permissions(target.role)
    }

    pub fn can_create_role(&self, proposed: &Role) -> bool {
        proposed.definition.builtin_key.is_none()
            && self.has(Action::RolesCreate, Resource::Role(proposed))
            && self.covers_permissions(proposed)
    }

    /// Permission and level edits affect every assignee, even when removing grants.
    pub fn can_edit_role(&self, current: &Role, proposed: &Role) -> bool {
        current.role_id() == proposed.role_id()
            && current.definition.builtin_key == proposed.definition.builtin_key
            && current.definition.builtin_key != Some(BuiltinRole::Superadmin)
            && self.has(Action::RolesEdit, Resource::Role(current))
            && self.has(Action::RolesEdit, Resource::Role(proposed))
            && self.covers_permissions(current)
            && self.covers_permissions(proposed)
    }

    /// Checks both the account's current role and its proposed destination.
    pub fn can_assign_role(&self, target: UserTarget<'_>, destination: &Role) -> bool {
        self.assignment_allowed(Some(target), destination)
    }

    pub fn can_create_user(&self, destination: &Role) -> bool {
        self.has(Action::UsersCreate, Resource::Global)
            && self.assignment_allowed(None, destination)
    }

    fn assignment_allowed(&self, target: Option<UserTarget<'_>>, destination: &Role) -> bool {
        if !self.covers_permissions(destination)
            || target.is_some_and(|target| !self.compatible(target.role))
        {
            return false;
        }
        if target.is_none() && destination.definition.builtin_key == Some(BuiltinRole::Member) {
            return true;
        }
        match self.role.grants.get(&Action::UsersAssignRole) {
            Some(ResolvedScope::All) => true,
            Some(ResolvedScope::Assignment {
                target: bound,
                destination: limit,
            }) => {
                target.is_none_or(|target| bound.matches(target.role.position))
                    && limit.matches(destination.position)
            }
            _ => false,
        }
    }

    pub fn can_preview_draft(&self, pipeline: PipelineAccess) -> bool {
        self.has(Action::PipelinesCapture, Resource::Pipeline(pipeline))
            && self.has(Action::PipelinesEdit, Resource::Pipeline(pipeline))
            && self.has(Action::PipelinesPreviewDraft, Resource::Pipeline(pipeline))
    }
}

fn pipeline_grants(user_id: Uuid, access: PipelineAccess, action: Action) -> bool {
    if action.target_kind() != TargetKind::Pipeline {
        return false;
    }
    if access.owner_user_id == Some(user_id) {
        return true;
    }
    use Action::*;
    match access.invitation {
        Some(PipelineRole::Editor) => matches!(
            action,
            PipelinesView
                | PipelinesCapture
                | PipelinesEdit
                | PipelinesOperate
                | PipelinesPreviewDraft
                | PipelinesInvite
        ),
        Some(PipelineRole::Viewer) => matches!(action, PipelinesView | PipelinesCapture),
        None => false,
    }
}

#[cfg(test)]
mod tests;
