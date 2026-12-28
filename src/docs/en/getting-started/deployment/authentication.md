---
description: How single sign-on works in Patrolli, which identity provider guide to follow, and what each OIDC setting means.
---

# Authentication

Every Patrolli cluster has its own users, who sign in with a username and a password. You can add single sign-on (SSO) with an identity provider that supports OpenID Connect (OIDC). After you sign in to the provider once, the web interface shows data from every cluster where you have an account, and you switch clusters without signing in again.

## Choose a provider

- [Keycloak](./authentication-keycloak): run your own identity provider.
- [Google Workspace](./authentication-google-workspace): sign in with the Google accounts of your organization.

The two providers need different settings:

| | Keycloak | Google Workspace |
| --- | --- | --- |
| `token_source` | `access_token` | `id_token` |
| `username_claim_path` | `preferred_username` | `email` |
| Patrolli username | Keycloak username | Google email address |
| Address of the web interface | HTTP or HTTPS, IP address allowed | HTTPS with a public domain name |
| Session renewed without a new sign-in | Yes | No |

The web interface and each cluster accept one OIDC provider at a time. Signing in with a username and a password keeps working next to it.

## How single sign-on works

1. The provider checks who you are and gives the web interface a token.
2. The web interface sends the token to the clusters.
3. Each cluster checks the token by itself and looks for a matching user.

The provider does not create users in Patrolli. A login works on a cluster only when that cluster has an active user with the same username and with **Allow SSO** turned on.

At the first sign-in, the cluster finds the user by username and links it to the provider account. Later sign-ins use this link, so they keep working when the username changes on either side. To link a user to another provider account, turn off **Allow SSO** for the user and save, then turn it on again.

## Settings

### Web interface settings

These fields go under `auth.oidc` in `config-web.yaml`:

- **`issuer`:** the OIDC issuer URL. The `patrolli-web` container must reach it.
- **`client_id` and `client_secret`:** the client that you create at the provider. For public PKCE clients without `client_secret`, set the `OIDC_COOKIE_SECRET` environment variable on `patrolli-web` in multi-replica deployments so signed OIDC transaction cookies remain valid across replicas.
- **`redirect_uri` (optional):** the callback address that the provider sends the browser back to. When set to an absolute `http://` or `https://` URL, its path must be `/auth/oidc/callback` (with no query string, fragment, or embedded credentials) and that exact URL is used. When omitted (or set to `/auth/oidc/callback`), the web interface derives it from the incoming request host and protocol. The resulting address must match the one registered at the provider.
- **`scopes` (optional):** OIDC scopes requested during sign-in (defaults to `openid profile email`). Some providers, such as Microsoft Entra ID, Auth0, Okta, or Dex, need `offline_access` to issue refresh tokens.
- **`token_source` (optional):** which token to forward to clusters, `id_token` (default) or `access_token`. Use `access_token` only when it is a JWT whose audience contains the client ID. With `id_token`, if the provider omits `id_token` from refresh responses and issues an opaque `access_token`, users must sign in again when the token expires.
- **`token_endpoint_auth_method` (optional):** client authentication method for the token endpoint (`client_secret_post` or `client_secret_basic`). Auto-detected from OIDC discovery metadata when omitted.
- **`display_name` (optional):** label shown on the sign-in button (`Sign in with <display_name>`). Defaults to `SSO`.
- **`ca_cert_path` (optional):** the CA that signed the provider certificate. Omit it when the certificate comes from a public CA.

### Cluster settings

These fields go under `global.backend.api.auth.oidc` in the `config.yaml` of every node:

- **`issuer`:** the issuer that the provider writes into every token. It must match character for character.
- **`jwks_url`:** where the node downloads the public keys of the provider.
- **`audience`:** the client ID. The node rejects tokens issued for another client.
- **`username_claim_path`:** the token claim that the node compares with Patrolli usernames. Use dots for a nested claim, such as `ext.login`.
- **`tls.ca_cert_path` (optional):** the CA that signed the provider certificate. Omit `tls` when the certificate comes from a public CA.

## Other providers

Any provider that supports OIDC discovery and signs its tokens with a public key can work. Open `<issuer>/.well-known/openid-configuration` and copy `issuer` and `jwks_uri` into the settings above. Then pick a claim that holds the Patrolli username and that users cannot change themselves.
