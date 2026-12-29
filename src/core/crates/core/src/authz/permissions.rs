// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use serde::{Deserialize, Serialize};

use super::scope::Scope;

macro_rules! actions {
    // Forward the bare string token so utoipa sees the same rename as serde.
    ($($variant:ident => $name:tt),+ $(,)?) => {
        #[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize, utoipa::ToSchema)]
        pub enum Action {
            $(#[serde(rename = $name)] $variant),+
        }

        impl Action {
            pub const ALL: &[Self] = &[$(Self::$variant),+];

            pub const fn as_str(self) -> &'static str {
                match self { $(Self::$variant => $name),+ }
            }
        }
    };
}

actions! {
    ConfigView => "config:view",
    ConfigCreate => "config:create",
    ConfigEdit => "config:edit",
    ConfigDelete => "config:delete",
    ConfigCapture => "config:capture",
    PipelinesCreate => "pipelines:create",
    PipelinesView => "pipelines:view",
    PipelinesEdit => "pipelines:edit",
    PipelinesOperate => "pipelines:operate",
    PipelinesDelete => "pipelines:delete",
    PipelinesManageHostsSinks => "pipelines:manage_hosts_sinks",
    PipelinesInvite => "pipelines:invite",
    PipelinesManageInvitations => "pipelines:manage_invitations",
    PipelinesTransferOwnership => "pipelines:transfer_ownership",
    PipelinesPreviewDraft => "pipelines:preview_draft",
    PipelinesCapture => "pipelines:capture",
    UsersView => "users:view",
    UsersViewEmail => "users:view_email",
    UsersViewSso => "users:view_sso",
    UsersEditSelf => "users:edit_self",
    UsersChangeOwnPassword => "users:change_own_password",
    UsersCreate => "users:create",
    UsersEdit => "users:edit",
    UsersResetPassword => "users:reset_password",
    UsersSetStatus => "users:set_status",
    UsersManageSso => "users:manage_sso",
    UsersDelete => "users:delete",
    UsersAssignRole => "users:assign_role",
    RolesView => "roles:view",
    RolesCreate => "roles:create",
    RolesEditMetadata => "roles:edit_metadata",
    RolesEdit => "roles:edit",
    RolesDelete => "roles:delete",
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum TargetKind {
    Global,
    User,
    Role,
    Pipeline,
    Assignment,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, utoipa::ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum ScopeKind {
    All,
    #[serde(rename = "self")]
    SelfOnly,
    BelowActor,
    AtOrBelowActor,
    RoleAssignment,
}

impl Action {
    pub(super) fn target_kind(self) -> TargetKind {
        use Action::*;
        match self {
            UsersView
            | UsersViewEmail
            | UsersViewSso
            | UsersEditSelf
            | UsersChangeOwnPassword
            | UsersEdit
            | UsersResetPassword
            | UsersSetStatus
            | UsersManageSso
            | UsersDelete => TargetKind::User,
            RolesCreate | RolesEditMetadata | RolesEdit | RolesDelete => TargetKind::Role,
            UsersAssignRole => TargetKind::Assignment,
            PipelinesView
            | PipelinesEdit
            | PipelinesOperate
            | PipelinesDelete
            | PipelinesManageHostsSinks
            | PipelinesInvite
            | PipelinesManageInvitations
            | PipelinesTransferOwnership
            | PipelinesPreviewDraft
            | PipelinesCapture => TargetKind::Pipeline,
            ConfigView | ConfigCreate | ConfigEdit | ConfigDelete | ConfigCapture
            | PipelinesCreate | UsersCreate | RolesView => TargetKind::Global,
        }
    }

    pub(super) fn accepts(self, scope: &Scope) -> bool {
        let kind = match scope {
            Scope::All => ScopeKind::All,
            Scope::SelfOnly => ScopeKind::SelfOnly,
            Scope::BelowActor => ScopeKind::BelowActor,
            Scope::AtOrBelowActor => ScopeKind::AtOrBelowActor,
            Scope::RoleAssignment { .. } => ScopeKind::RoleAssignment,
        };
        self.scope_kinds().contains(&kind)
    }

    pub fn scope_kinds(self) -> &'static [ScopeKind] {
        use Action::*;
        use ScopeKind::*;
        match self {
            UsersEditSelf | UsersChangeOwnPassword => &[SelfOnly],
            UsersViewEmail | UsersViewSso => &[All, SelfOnly],
            UsersEdit | UsersResetPassword | UsersSetStatus | UsersManageSso | UsersDelete
            | RolesCreate | RolesEditMetadata | RolesEdit | RolesDelete => {
                &[All, BelowActor, AtOrBelowActor]
            }
            UsersAssignRole => &[All, RoleAssignment],
            ConfigView
            | ConfigCreate
            | ConfigEdit
            | ConfigDelete
            | ConfigCapture
            | PipelinesCreate
            | PipelinesView
            | PipelinesEdit
            | PipelinesOperate
            | PipelinesDelete
            | PipelinesManageHostsSinks
            | PipelinesInvite
            | PipelinesManageInvitations
            | PipelinesTransferOwnership
            | PipelinesPreviewDraft
            | PipelinesCapture
            | UsersView
            | UsersCreate
            | RolesView => &[All],
        }
    }

    pub(super) fn needs_composite_check(self) -> bool {
        matches!(
            self,
            Self::UsersCreate
                | Self::UsersAssignRole
                | Self::RolesCreate
                | Self::RolesEdit
                | Self::PipelinesPreviewDraft
        )
    }
}
