# Backend access control

Read this before changing authentication, permissions, user management, or pipeline access. This page describes enforced behavior and calls out policy that is not yet wired into the API.

## Roles and scopes

- A user has one cluster-local role. Local bearer tokens and trusted SSO tokens resolve to an enabled account in the receiving cluster. Do not treat token claims as current grants or carry role assignments between clusters.
- A grant pairs an action with a scope. Administration levels order targets for relative scopes; a level grants no permission or inheritance by itself. Member and Operator share Standard; Admin and Superadmin share Protected. An explicit `all` scope still applies regardless of the holder's level, subject to mandatory safeguards.
- Use the typed policy in [`authz`](../../crates/core/src/authz/mod.rs). The [action registry](../../crates/core/src/authz/permissions.rs) defines valid actions and scopes. [V8](../../crates/core/migrations/V8__access_control.sql) seeds the initial grants. [V10](../../crates/core/migrations/V10__role_metadata_permissions.sql) removes the separate delegation permission and grants metadata editing to builtin Admin and Superadmin only. Existing custom roles keep their other grants. Creation, editing or assignment grants previously blocked by the delegation requirement can become usable after upgrade. Update all API nodes together. Do not authorize by role display name.
- The permission ceiling is mandatory. To cover a role, the caller's own cluster role must grant every action in it at equal or wider scope. Resolve relative scopes at each role's own level and compare both assignment bounds. Pipeline ownership and invitations do not count.

## Request and resource checks

- Register every HTTP route and WebSocket in [`create_router`](../../crates/api/src/lib.rs) with an explicit [`Access`](../../crates/api/src/api_router.rs) policy. Only `Public` skips authentication. `Permission` and `AllOf` check global actions; `ResourceScoped` leaves the target-specific checks to the handler. `Authenticated` alone checks no grants.
- [Authentication middleware](../../crates/api/src/jwt.rs) validates the token, resolves the current local account, and attaches an `Actor`. The [authorization loader](../../crates/core/src/db/authz.rs) loads current account state and grants in one statement, with optional target and destination roles. Invalid stored definitions fail closed. The actor attached to a request is a snapshot, not a lock on the account's authority.
- Shared configuration operations use `Resource::Global` with `config:view`, `config:create`, `config:edit`, or `config:delete`. Member can read; Operator, Admin, and Superadmin can also write. Check every effective action for compound operations. Ordinary configuration operations check access at acceptance and may finish after later revocation.
- Raw processor list and update routes can read and edit any processor, including pipeline-owned ones. That is intentional for now; per-pipeline checks on these routes are deferred. Raw processor and sink writes preserve stored connections; pipeline APIs own pipeline wiring. Hosts, items, and sinks remain shared configuration even when pipelines use them.
- The raw processor create and delete routes, direct processor capture WebSocket, and aggregate processor builder route are removed. Use the pipeline canvas APIs and processor-group preview for pipeline resources.
- [Item-stats WebSockets](../../crates/api/src/handlers/items/subscribe_stats.rs) require `config:view` before upgrade and reload current authority before each nonempty stats fetch. Idle sockets do not query the database. A fetch that already passed authorization may finish after revocation; the next denied or failed check closes the socket. Token expiry ends the session independently, even while idle.

## User management and recovery

- `users:view` allows basic account reads. `users:view_email` and `users:view_sso` independently control response fields. Member and Operator can read their own email and SSO status; Admin and Superadmin can read those fields on any account. `users:manage_sso` is separate and does not imply read access. Use the shared response projection in the [user handlers](../../crates/api/src/handlers/users/mod.rs).
- Check each supplied account-update field. `users:edit_self` covers own display name and email; username edits require `users:edit`. Status and SSO changes require `users:set_status` and `users:manage_sso`. Self-service local password changes require `users:change_own_password` and the current password; a password in a generic update requires `users:reset_password`. Change roles through `PUT /api/v1/users/{user_id}/role`, not generic account updates.
- `can_create_user` requires `users:create` and coverage of the initial role's current grants. Only builtin Member (omitted or selected by UUID) skips the assignment check. Other roles also require `users:assign_role` covering the destination level. A new account has no current target.
- `can_assign_role` always requires `users:assign_role`, even for reassignment to Member. Check the current target and destination levels, but compare grants only with the destination. Admin can promote a lower account to an Admin-equivalent role but cannot then manage that peer or assign Superadmin's broader grants.
- Preserve the lock order in `lock_account_write`: users table, account rows in UUID order, then authorization definitions. Keep password hashing outside these locks. After locking, reload authority with `account_write_authorization`; for SSO callers, the account must still allow SSO and match the verified subject.
- Use the removal lock for operations that may delete, disable or demote the last recovery account. Only **enabled builtin Superadmins with a local password** count. Check authorization, enforce `protect_last_enabled_superadmin` and write in the same transaction.
- [V7](../../crates/core/migrations/V7__bootstrap_state.sql) records bootstrap state in `configs`. A completed bootstrap must not run again if a user disappears. [Startup](../../crates/core/src/db/mod.rs) creates the first account as builtin Superadmin when bootstrap is pending and credentials are supplied. V8 assigns existing users Superadmin without changing their enabled status. Ordinary user creation defaults to Member. Preserve builtin role identities and the database guards for Superadmin's definition, grants, and level ordering.

## Pipeline access

- Pipeline list, detail, canvas graph, and node reads require ownership, an Editor or Viewer invitation, or `pipelines:view` for all pipelines. Lists filter access before counting and paging. Pipelines have no stored visibility setting. Deleting an owner leaves their pipelines unowned and preserves their running status and other users' invitations.
- Creating a pipeline requires `pipelines:create`. Existing pipeline writes check the required action after locking the pipeline and reading the caller's invitation. Metadata updates also check `pipelines:operate` for status changes and `pipelines:manage_hosts_sinks` for changes to the available hosts or sinks. Access depends on ownership, invitations, and permissions.
- Anyone who can view the pipeline can list its invitations. The list shows each invitee's user ID, username, display name, and pipeline role.
- `PATCH /api/v1/pipelines/{pipeline_id}/invitations` applies explicit `add`, `update`, and `remove` lists in one transaction. Omitted users are unchanged. Adding requires `pipelines:invite` and never overwrites an existing invitation. Updating and removing require `pipelines:manage_invitations` and only affect existing invitations. Disabled recipients remain disabled.

- Owners and callers with `pipelines:transfer_ownership` for all pipelines can transfer ownership to a local account. The same endpoint recovers an unowned pipeline. The new owner no longer needs an invitation, and the previous owner gets none automatically. Other invitations and the pipeline's running state are unchanged. A disabled recipient stays disabled.

- The processor-group preview WebSocket requires `pipelines:capture`. Running an unsaved draft also requires `pipelines:edit` and `pipelines:preview_draft`. The server rechecks access and token expiry after capture setup or resume, before sending samples. Once connected, it keeps checking while the session is open. If access is lost, the API closes the session and stops starting new records. A processor chain already running for a record can finish, but the API discards its result.

## Policy not yet enforced by the API

- Role-definition management is separate from account role assignment. The action registry and policy checks exist, but role-definition management endpoints do not. Backend UI capability responses are also deferred. Derive any future capability responses from existing grants and safeguards; do not store menu permissions.

## Verification

Update the relevant permission checks, integration tests, and [OpenAPI contract](../../openapi.json) together. Focused tests live in [`authz/tests.rs`](../../crates/core/src/authz/tests.rs) and the app integration suites for [configuration](../../crates/app/tests/api_config_authorization_test.rs), [user authorization](../../crates/app/tests/api_user_authorization_test.rs), [Superadmin safety](../../crates/app/tests/api_user_safety_test.rs), and [item stats](../../crates/app/tests/api_item_stats_ws_test.rs).
