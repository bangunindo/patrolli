// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use super::*;

const STANDARD: Uuid = Uuid::from_u128(1);
const ADMIN: Uuid = Uuid::from_u128(2);
const HIGHER: Uuid = Uuid::from_u128(3);
const CALLER: Uuid = Uuid::from_u128(10);
const OTHER: Uuid = Uuid::from_u128(11);

fn levels() -> AdministrationLevels {
    AdministrationLevels::new([(STANDARD, 0), (ADMIN, 100), (HIGHER, 200)].map(
        |(level_id, sort_order)| LevelDefinition {
            level_id,
            sort_order,
        },
    ))
    .unwrap()
}

fn definition(level: Uuid, grants: impl IntoIterator<Item = (Action, Scope)>) -> RoleDefinition {
    RoleDefinition {
        role_id: Uuid::now_v7(),
        builtin_key: None,
        administration_level_id: level,
        permissions: grants
            .into_iter()
            .map(|(action, scope)| Grant { action, scope })
            .collect(),
    }
}

fn role(level: Uuid, grants: impl IntoIterator<Item = (Action, Scope)>) -> Role {
    Role::validate(definition(level, grants), &levels()).unwrap()
}

fn actor(role: Role) -> Actor {
    Actor::new(CALLER, true, role).unwrap()
}

fn admin() -> Actor {
    actor(role(
        ADMIN,
        [
            (Action::RolesEditMetadata, Scope::BelowActor),
            (Action::RolesCreate, Scope::BelowActor),
            (Action::RolesEdit, Scope::BelowActor),
            (Action::RolesDelete, Scope::BelowActor),
            (Action::UsersCreate, Scope::All),
            (Action::UsersEdit, Scope::BelowActor),
            (
                Action::UsersAssignRole,
                Scope::RoleAssignment {
                    target: LevelScope::BelowActor,
                    destination: LevelScope::AtOrBelowActor,
                },
            ),
        ],
    ))
}

#[test]
fn definitions_reject_unknown_fixed_and_incompatible_scopes() {
    assert!(serde_json::from_str::<Action>(r#""users:typo""#).is_err());
    for json in [
        r#"{"kind":"unknown"}"#,
        r#"{"kind":"all","extra":true}"#,
        r#"{"kind":"below_actor","level_id":"00000000-0000-0000-0000-000000000001"}"#,
        r#"{"kind":"below_level","level_id":"00000000-0000-0000-0000-000000000001"}"#,
        r#"{"kind":"role_assignment","target":{"kind":"self"},"destination":{"kind":"all"}}"#,
    ] {
        assert!(serde_json::from_str::<Scope>(json).is_err(), "{json}");
    }
    for (action, scope) in [
        (Action::ConfigEdit, Scope::SelfOnly),
        (Action::UsersViewEmail, Scope::BelowActor),
        (Action::UsersViewSso, Scope::BelowActor),
    ] {
        assert!(matches!(
            Role::validate(definition(STANDARD, [(action, scope)]), &levels()),
            Err(Error::InvalidScope(_))
        ));
    }
    assert!(matches!(
        Role::validate(definition(Uuid::nil(), []), &levels()),
        Err(Error::MissingLevel(_))
    ));
    assert!(matches!(
        Role::validate(
            definition(STANDARD, vec![(Action::ConfigView, Scope::All); 2]),
            &levels()
        ),
        Err(Error::DuplicateGrant(_))
    ));
    assert!(matches!(
        Actor::new(CALLER, false, role(STANDARD, [])),
        Err(Error::DisabledAccount)
    ));
    assert!(AdministrationLevels::new([]).is_err());
    let repeated = LevelDefinition {
        level_id: STANDARD,
        sort_order: 0,
    };
    assert!(AdministrationLevels::new([repeated, repeated]).is_err());
}

#[test]
fn level_zero_can_hold_administrative_permissions_without_implicit_authority() {
    let target = role(STANDARD, []);
    let low = actor(role(STANDARD, [(Action::UsersEdit, Scope::BelowActor)]));
    let user = Resource::User(UserTarget {
        user_id: OTHER,
        role: &target,
    });
    assert!(!low.allows(Action::UsersEdit, user));
    assert!(!actor(role(HIGHER, [])).allows(Action::UsersEdit, user));
    assert!(
        actor(role(STANDARD, [(Action::UsersEdit, Scope::All)])).allows(Action::UsersEdit, user)
    );
    assert!(
        actor(role(STANDARD, [(Action::UsersEdit, Scope::AtOrBelowActor)]))
            .allows(Action::UsersEdit, user)
    );
}

#[test]
fn the_same_relative_permission_follows_each_holders_level() {
    let level_definitions = [
        (STANDARD, 0),
        (ADMIN, 100),
        (HIGHER, 200),
        (Uuid::from_u128(4), 300),
        (Uuid::from_u128(5), 400),
    ];
    let levels = AdministrationLevels::new(level_definitions.map(|(level_id, sort_order)| {
        LevelDefinition {
            level_id,
            sort_order,
        }
    }))
    .unwrap();
    for (holder_id, holder_position) in level_definitions {
        let holder = actor(
            Role::validate(
                definition(holder_id, [(Action::UsersEdit, Scope::BelowActor)]),
                &levels,
            )
            .unwrap(),
        );
        for (target_id, target_position) in level_definitions {
            let target = Role::validate(definition(target_id, []), &levels).unwrap();
            assert_eq!(
                holder.allows(
                    Action::UsersEdit,
                    Resource::User(UserTarget {
                        user_id: OTHER,
                        role: &target
                    })
                ),
                target_position < holder_position
            );
        }
    }
}

#[test]
fn delegation_compares_resolved_authority_not_just_relative_scope_names() {
    let admin = admin();
    assert!(admin.covers_permissions(admin.role()));
    assert!(!admin.can_create_role(admin.role()));
    let mut proposed = admin.role().definition().clone();
    proposed.administration_level_id = STANDARD;
    assert!(admin.can_create_role(&Role::validate(proposed, &levels()).unwrap()));
    assert!(!admin.covers_permissions(&role(HIGHER, [(Action::UsersEdit, Scope::BelowActor)])));
    assert!(!admin.covers_permissions(&role(ADMIN, [(Action::UsersEdit, Scope::AtOrBelowActor)])));
    assert!(!admin.covers_permissions(&role(ADMIN, [(Action::UsersEdit, Scope::All)])));
    assert!(!admin.covers_permissions(&role(ADMIN, [(Action::RolesDelete, Scope::All)])));
    let expanded_assignment = role(
        HIGHER,
        [(
            Action::UsersAssignRole,
            Scope::RoleAssignment {
                target: LevelScope::BelowActor,
                destination: LevelScope::AtOrBelowActor,
            },
        )],
    );
    assert!(!admin.covers_permissions(&expanded_assignment));
    let unrestricted = actor(role(
        STANDARD,
        [(
            Action::UsersAssignRole,
            Scope::RoleAssignment {
                target: LevelScope::All,
                destination: LevelScope::All,
            },
        )],
    ));
    assert!(
        unrestricted.covers_permissions(&role(HIGHER, [(Action::UsersAssignRole, Scope::All)]))
    );
}

#[test]
fn creation_eligibility_does_not_authorize_a_proposal() {
    let creator = admin();
    let low = role(STANDARD, []);
    assert!(creator.can_start_role_creation());
    assert!(creator.can_create_role(&low));
    assert!(!creator.can_create_role(&role(HIGHER, [])));
    assert!(!creator.can_create_role(&role(STANDARD, [(Action::ConfigEdit, Scope::All)])));
    assert!(!creator.allows(Action::RolesCreate, Resource::Role(&low)));

    let unprivileged = actor(role(ADMIN, []));
    assert!(!unprivileged.can_start_role_creation());
    assert!(!unprivileged.can_create_role(&low));
    assert!(!unprivileged.can_start_user_creation());
    let mut member = definition(STANDARD, []);
    member.builtin_key = Some(BuiltinRole::Member);
    let member = Role::validate(member, &levels()).unwrap();
    assert!(!unprivileged.can_create_user(&member));
}

#[test]
fn assignment_checks_current_target_destination_and_delegation_independently() {
    let admin = admin();
    let member = role(STANDARD, []);
    let equivalent = admin.role();
    let target = UserTarget {
        user_id: OTHER,
        role: &member,
    };
    assert!(admin.can_start_role_assignment(target));
    assert!(admin.can_assign_role(target, equivalent));
    assert!(admin.can_create_user(equivalent));
    let peer = UserTarget {
        user_id: OTHER,
        role: equivalent,
    };
    assert!(!admin.can_start_role_assignment(peer));
    assert!(!admin.can_assign_role(peer, &member));
    assert!(!admin.can_assign_role(target, &role(HIGHER, [])));
    assert!(!admin.can_assign_role(target, &role(ADMIN, [(Action::UsersEdit, Scope::All)])));
    assert!(!actor(role(ADMIN, [(Action::UsersCreate, Scope::All)])).can_create_user(&member));
    assert!(!admin.allows(Action::UsersAssignRole, Resource::User(target)));
}

#[test]
fn only_initial_builtin_member_skips_assignment_and_never_the_ceiling() {
    let creator = actor(role(
        STANDARD,
        [
            (Action::UsersCreate, Scope::All),
            (Action::UsersViewEmail, Scope::SelfOnly),
        ],
    ));
    assert!(creator.can_start_user_creation());
    assert!(!creator.allows(Action::UsersCreate, Resource::Global));
    let mut member = definition(STANDARD, [(Action::UsersViewEmail, Scope::SelfOnly)]);
    assert!(!creator.can_create_user(&Role::validate(member.clone(), &levels()).unwrap()));
    member.builtin_key = Some(BuiltinRole::Member);
    let destination = Role::validate(member.clone(), &levels()).unwrap();
    assert!(creator.can_create_user(&destination));
    assert!(!creator.can_assign_role(
        UserTarget {
            user_id: OTHER,
            role: &destination
        },
        &destination
    ));
    member.permissions[0].scope = Scope::All;
    assert!(!creator.can_create_user(&Role::validate(member, &levels()).unwrap()));
}

#[test]
fn renaming_does_not_require_the_grants_needed_to_revoke_or_delete() {
    let manager = actor(role(
        ADMIN,
        [
            (Action::RolesEditMetadata, Scope::BelowActor),
            (Action::RolesEdit, Scope::All),
            (Action::RolesDelete, Scope::All),
            (Action::UsersAssignRole, Scope::All),
        ],
    ));
    let powerful = role(STANDARD, [(Action::ConfigEdit, Scope::All)]);
    let mut stripped = powerful.definition().clone();
    stripped.permissions.clear();
    let stripped = Role::validate(stripped, &levels()).unwrap();
    assert!(manager.allows(Action::RolesEditMetadata, Resource::Role(&powerful)));
    assert!(!manager.allows(Action::RolesEditMetadata, Resource::Role(manager.role())));
    assert!(!manager.can_start_role_edit(&powerful));
    assert!(manager.can_start_role_edit(&stripped));
    assert!(!manager.can_edit_role(&powerful, &stripped));
    assert!(!manager.can_edit_role(&stripped, &powerful));
    assert!(!manager.allows(Action::RolesDelete, Resource::Role(&powerful)));
    assert!(manager.allows(Action::RolesDelete, Resource::Role(&stripped)));
    let target = UserTarget {
        user_id: OTHER,
        role: &powerful,
    };
    assert!(manager.can_start_role_assignment(target));
    assert!(manager.can_assign_role(target, &stripped));
    assert!(!manager.can_assign_role(target, &powerful));
}

#[test]
fn role_edit_scope_must_reach_a_different_level_to_offer_a_move() {
    let low = role(STANDARD, []);
    let middle = role(ADMIN, []);
    let editor = |level| actor(role(level, [(Action::RolesEdit, Scope::BelowActor)]));

    assert!(editor(ADMIN).can_start_role_edit(&low));
    assert!(!editor(ADMIN).role_edit_scope_includes_another_level(&low));
    assert!(editor(HIGHER).role_edit_scope_includes_another_level(&low));
    assert!(editor(HIGHER).role_edit_scope_includes_another_level(&middle));
}

#[test]
fn role_edits_check_current_and_proposed_levels_and_permission_expansion() {
    let manager = actor(role(
        ADMIN,
        [
            (Action::RolesEdit, Scope::BelowActor),
            (Action::UsersEdit, Scope::BelowActor),
        ],
    ));
    let low = role(STANDARD, [(Action::UsersEdit, Scope::BelowActor)]);
    let mut raised = low.definition().clone();
    raised.administration_level_id = ADMIN;
    let raised = Role::validate(raised, &levels()).unwrap();
    assert!(manager.can_edit_role(&low, &low));
    assert!(!manager.can_edit_role(&low, &raised));
    assert!(!manager.can_edit_role(&raised, &low));
    let mut beyond = low.definition().clone();
    beyond.administration_level_id = HIGHER;
    assert!(!manager.covers_permissions(&Role::validate(beyond, &levels()).unwrap()));
    let unrestricted = actor(role(
        ADMIN,
        [
            (Action::RolesEdit, Scope::All),
            (Action::RolesDelete, Scope::All),
        ],
    ));
    let mut builtin = definition(ADMIN, []);
    builtin.builtin_key = Some(BuiltinRole::Superadmin);
    let builtin = Role::validate(builtin, &levels()).unwrap();
    assert!(!unrestricted.can_start_role_edit(&builtin));
    assert!(!unrestricted.can_edit_role(&builtin, &builtin));
    assert!(!unrestricted.allows(Action::RolesDelete, Resource::Role(&builtin)));
    let different_levels = AdministrationLevels::new([
        LevelDefinition {
            level_id: STANDARD,
            sort_order: 0,
        },
        LevelDefinition {
            level_id: ADMIN,
            sort_order: 101,
        },
        LevelDefinition {
            level_id: HIGHER,
            sort_order: 200,
        },
    ])
    .unwrap();
    let changed_view = Role::validate(low.definition().clone(), &different_levels).unwrap();
    assert!(!manager.covers_permissions(&changed_view));
}

#[test]
fn pipeline_access_is_independent_of_cluster_role_and_has_no_public_fallback() {
    let member = actor(role(STANDARD, []));
    let actions = [
        Action::PipelinesView,
        Action::PipelinesCapture,
        Action::PipelinesEdit,
        Action::PipelinesOperate,
        Action::PipelinesInvite,
        Action::PipelinesDelete,
        Action::PipelinesManageHostsSinks,
        Action::PipelinesManageInvitations,
        Action::PipelinesTransferOwnership,
    ];
    for (owner, invitation, expected) in [
        (Some(CALLER), None, [true; 9]),
        (
            Some(OTHER),
            Some(PipelineRole::Editor),
            [true, true, true, true, true, false, false, false, false],
        ),
        (
            Some(OTHER),
            Some(PipelineRole::Viewer),
            [true, true, false, false, false, false, false, false, false],
        ),
        (None, None, [false; 9]),
    ] {
        let access = PipelineAccess {
            owner_user_id: owner,
            invitation,
        };
        for (action, expected) in actions.into_iter().zip(expected) {
            assert_eq!(
                member.allows(action, Resource::Pipeline(access)),
                expected,
                "{action:?}"
            );
        }
        assert_eq!(
            member.can_preview_draft(access),
            owner == Some(CALLER) || invitation == Some(PipelineRole::Editor)
        );
        assert!(!member.allows(Action::ConfigEdit, Resource::Pipeline(access)));
        assert!(!member.allows(Action::PipelinesCreate, Resource::Global));
    }
    let orphan = PipelineAccess {
        owner_user_id: None,
        invitation: None,
    };
    let without_capture = actor(role(
        ADMIN,
        [
            (Action::PipelinesEdit, Scope::All),
            (Action::PipelinesPreviewDraft, Scope::All),
        ],
    ));
    assert!(!without_capture.can_preview_draft(orphan));
    let complete = actor(role(
        ADMIN,
        [
            (Action::PipelinesCapture, Scope::All),
            (Action::PipelinesEdit, Scope::All),
            (Action::PipelinesPreviewDraft, Scope::All),
        ],
    ));
    assert!(complete.can_preview_draft(orphan));
    assert!(!complete.allows(Action::PipelinesEdit, Resource::Global));
}

#[test]
fn private_fields_and_management_have_separate_scopes() {
    let member_role = role(
        STANDARD,
        [
            (Action::UsersViewEmail, Scope::SelfOnly),
            (Action::UsersViewSso, Scope::SelfOnly),
            (Action::UsersEditSelf, Scope::SelfOnly),
        ],
    );
    let member = actor(member_role.clone());
    let own = UserTarget {
        user_id: CALLER,
        role: &member_role,
    };
    let other = UserTarget {
        user_id: OTHER,
        role: &member_role,
    };
    assert!(member.can_edit_profile(own));
    assert!(!member.can_edit_profile(other));
    assert!(admin().can_edit_profile(other));
    let own = Resource::User(own);
    let other = Resource::User(other);
    assert!(member.allows(Action::UsersViewEmail, own));
    assert!(!member.allows(Action::UsersViewEmail, other));
    assert!(member.allows(Action::UsersViewSso, own));
    assert!(!member.allows(Action::UsersViewSso, other));
    assert!(!member.allows(Action::UsersManageSso, own));
    assert!(member.allows(Action::UsersEditSelf, own));
    assert!(!member.allows(Action::UsersEdit, own));
    let reader = actor(role(
        ADMIN,
        [
            (Action::UsersViewEmail, Scope::All),
            (Action::UsersViewSso, Scope::All),
        ],
    ));
    assert!(reader.allows(Action::UsersViewEmail, other));
    assert!(!reader.allows(Action::UsersEdit, other));
    assert!(reader.allows(Action::UsersViewSso, other));
    assert!(!reader.allows(Action::UsersManageSso, other));
}

#[test]
fn sign_in_changes_require_level_action_and_grant_coverage() {
    let caller = |scope: Scope| {
        actor(role(
            ADMIN,
            [
                (Action::ConfigView, Scope::All),
                (Action::UsersEdit, Scope::BelowActor),
                (Action::UsersResetPassword, scope),
            ],
        ))
    };
    let admin = caller(Scope::BelowActor);
    let can_reset = |actor: &Actor, role: &Role| {
        actor.can_change_sign_in(
            Action::UsersResetPassword,
            UserTarget {
                user_id: OTHER,
                role,
            },
        )
    };

    let covered = role(STANDARD, [(Action::ConfigView, Scope::All)]);
    assert!(can_reset(&admin, &covered));
    let missing_grant = role(STANDARD, [(Action::ConfigEdit, Scope::All)]);
    assert!(!can_reset(&admin, &missing_grant));
    let wider_scope = role(STANDARD, [(Action::UsersEdit, Scope::All)]);
    assert!(!can_reset(&admin, &wider_scope));
    let peer = role(ADMIN, [(Action::ConfigView, Scope::All)]);
    assert!(!can_reset(&admin, &peer));
    assert!(can_reset(&caller(Scope::All), &peer));
    let without_action = actor(role(ADMIN, [(Action::ConfigView, Scope::All)]));
    assert!(!can_reset(&without_action, &covered));
}
