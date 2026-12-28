---
description: Sign in to every Patrolli cluster with the Google Workspace accounts of your organization.
---

# Google Workspace

This guide adds single sign-on with Google Workspace to the deployment from [Multiple Cluster](./multiple-cluster). Only accounts of your own organization can sign in, because the Google app is **Internal**.

For how single sign-on works and what each setting means, see [Authentication](./authentication).

## Before you begin

You need the following:

- The deployment from [Multiple Cluster](./multiple-cluster), running. Run every command of this guide in its `patrolli` directory.
- A Google Cloud project that belongs to your Google Workspace organization, and permission to manage its OAuth settings.
- A domain name for the web interface. This guide uses `patrolli.example.com`. Replace it everywhere with your own domain name. Google rejects plain HTTP and IP addresses, except for `localhost`.
- A TLS certificate and its key for that domain name.
- Outbound HTTPS access to Google from the `patrolli-web` container and from every node.

## 1. Set up Google

Open the [Google Cloud console](https://console.cloud.google.com/) and select your project.

1. **Register the app**

    Open **Google Auth Platform**, then **Branding**. If the project has no app yet, Google asks for the same values in a short setup first. Enter an **App name**, such as `Patrolli`, and choose a **User support email**. Google shows both to the people who sign in.

    ![The Branding page with the app name and the user support email](./assets/authentication-google-workspace/branding.png)

    Under **Developer contact information**, enter an email address where Google can reach you about the project, and click **Save**. You can leave the other fields empty.

    ![The developer contact information with an email address and the Save button](./assets/authentication-google-workspace/branding-contact.png)

2. **Allow only your organization**

    If Google asks for the audience during the setup, choose **Internal**. Then open **Audience** and check that the **User type** is **Internal**. If it is **External**, click **Make internal**.

    ![The Audience page with Internal as the user type](./assets/authentication-google-workspace/audience-internal.png)

    ::: warning
    Do not click **Make external**. The **Internal** user type is what limits sign-in to your organization. Patrolli does not check which organization a Google account belongs to.
    :::

3. **Create a client for the web interface**

    Open **Clients** and click **Create client**. Choose **Web application** as the **Application type**, and enter a **Name**, such as `patrolli`.

    ![The Create OAuth client ID form with Web application as the type and patrolli as the name](./assets/authentication-google-workspace/create-client.png)

    Leave **Authorized JavaScript origins** empty. Under **Authorized redirect URIs**, click **Add URI** and enter this address:

    ```text
    https://patrolli.example.com/auth/oidc/callback
    ```

    Click **Create**. Google adds the domain of this address to the authorized domains of the app by itself.

    ![The redirect URI of the web interface and the Create button](./assets/authentication-google-workspace/create-client-redirect.png)

4. **Copy the client ID and the client secret**

    Google shows both values right after you create the client. Copy the client secret now, because Google does not show it again.

    To find the client ID later, open **Clients** and click the name of the client. If you lost the secret, click **Add secret** on the same page to create a new one.

    ![The page of the client with the client ID and the Add secret button](./assets/authentication-google-workspace/client-secret.png)

## 2. Connect the web interface

Copy the certificate and the key of your domain name to `certs/web.crt` and `certs/web.key`. The certificate file must also contain the intermediate certificates.

```sh
mkdir -p certs
```

Mount both files, publish port `443`, and add the `ssl` and `auth` blocks to `config-web.yaml`. The highlighted lines are new or changed. Replace `REPLACE_WITH_CLIENT_ID` and `REPLACE_WITH_CLIENT_SECRET` with the values that you copied.

::: code-group

```yaml{9,12-13} [web/compose.yaml]
name: patrolli-web

services:
    patrolli-web:
        image: patrolli-web
        container_name: patrolli-web
        restart: unless-stopped
        ports:
            - "443:3000"
        volumes:
            - ./config-web.yaml:/app/config-web.yaml:ro
            - ../certs/web.crt:/certs/web.crt:ro
            - ../certs/web.key:/certs/web.key:ro
        networks:
            - patrolli

networks:
    patrolli:
        external: true
```

```yaml{9-23} [web/config-web.yaml]
clusters:
    - name: Cluster A
      url: http://patrolli-a-1:8080
    - name: Cluster B
      url: http://patrolli-b-1:8080
    - name: Cluster C
      url: http://patrolli-c-1:8080

ssl:
    enabled: true
    cert: /certs/web.crt
    key: /certs/web.key
    reject_unauthorized: true

auth:
    oidc:
        issuer: https://accounts.google.com
        client_id: REPLACE_WITH_CLIENT_ID
        client_secret: REPLACE_WITH_CLIENT_SECRET
        redirect_uri: https://patrolli.example.com/auth/oidc/callback
        scopes: openid profile email
        token_source: id_token
        display_name: Google
```

:::

- **`redirect_uri`:** must match the address under **Authorized redirect URIs** exactly.
- **`scopes`:** keep `email`, because the clusters read the email address from the token. Do not add `offline_access`, which is not one of Google's scopes.
- **`token_source`:** must be `id_token`. The Google access token is meant for Google APIs, and the clusters cannot verify it.

[Settings](./authentication#web-interface-settings) describes every field.

::: info
If a reverse proxy already handles HTTPS for the domain name, leave out the `ssl` block, the certificate mounts, and the port change. The proxy must forward to port `3000` and send the `X-Forwarded-Proto` header. If only `config-web.yaml` changed, run `docker compose -f web/compose.yaml restart` instead of the next command.
:::

Recreate the container with the new settings:

```sh
docker compose -f web/compose.yaml up -d
```

## 3. Connect the clusters

Each cluster checks the Google tokens by itself. Add the same `oidc` block to the `config.yaml` of every node. The highlighted lines are new. This is the file of Cluster A:

::: code-group

```yaml{13-17} [cluster-a/config.yaml]
global:
    backend:
        db_url: postgresql://patrolli:change-me@patrolli-postgres:5432/patrolli_a
        cluster:
            node_id: 01a162d5-72de-7b62-bc3c-848dd2ea0567
            node_name: node-1
            metadata:
                advertise_address: patrolli-a-1:4636
        api:
            auth:
                local:
                    jwt_issuer: patrolli-a
                oidc:
                    issuer: https://accounts.google.com
                    jwks_url: https://www.googleapis.com/oauth2/v3/certs
                    audience: REPLACE_WITH_CLIENT_ID
                    username_claim_path: email
```

:::

- **`issuer` and `jwks_url`:** Google lists both addresses, as `issuer` and `jwks_uri`, at `https://accounts.google.com/.well-known/openid-configuration`.
- **`audience`:** the same client ID as in `config-web.yaml`.
- **`username_claim_path`:** `email`, because Google does not send `preferred_username`.

Restart the nodes, because they read this file only when they start:

```sh
docker compose -f cluster-a/compose.yaml restart
docker compose -f cluster-b/compose.yaml restart
docker compose -f cluster-c/compose.yaml restart
```

Check that each node accepts tokens from Google. If the command prints nothing, wait a few seconds and run it again:

```sh
docker logs patrolli-a-1 2>&1 | grep "OIDC issuer"
```

```text
2026-10-22T09:20:42.066810788+00:00  INFO patrolli::api::jwt: accepting tokens from OIDC issuer issuer=https://accounts.google.com
```

Run the same command for `patrolli-b-1` and `patrolli-c-1`.

## 4. Create the users

The username in Patrolli must be the Google email address. The first `admin` user does not match any Google account, so create a user for each person who signs in with Google.

1. **Sign in as `admin`**

    Open `https://patrolli.example.com`, pick **Cluster A**, and sign in with the username `admin` and its password.

2. **Create the user**

    Click **User Management**, then **Create User**. Enter the full email address, such as `andi@example.com`, as the **Username**. Keep **Allow SSO** on, enter a **Password**, and check that **Cluster** shows **Cluster A**. Click **Save**.

    ![The Create User form with a Google email address as the username and Allow SSO on](./assets/authentication-google-workspace/create-patrolli-user.png)

    The username must match the Google email address exactly, including upper and lower case. Patrolli does not use the **Email** field to find the user, so filling in only that field is not enough. The form also needs a password, which lets the user sign in to this cluster without Google.

3. **Repeat for the other clusters**

    Sign in to Cluster B and Cluster C as `admin`, and create the user in each cluster that the person works on.

Keep the `admin` user, so that you can still sign in when Google is not available.

### Use an existing user

If the person already has a Patrolli user, you do not need a new one. In **User Management**, edit the user, change the **Username** to the Google email address, and check that **Allow SSO** is on. Click **Save**. Do this in each cluster.

![The Edit User form with a Google email address as the username and Allow SSO on](./assets/authentication-google-workspace/edit-patrolli-user.png)

The person then also uses the new username to sign in with a password.

## 5. Sign in with Google

1. **Open the sign-in page**

    Open `https://patrolli.example.com` and click **Sign in with Google**.

    ![The Patrolli sign-in page with the Sign in with Google button](./assets/authentication-google-workspace/sign-in-with-google.png)

2. **Sign in to Google**

    Google shows its sign-in page. Enter the email address of your organization account, click **Next**, and follow the steps.

    ![The Google sign-in page with the email field and the Next button](./assets/authentication-google-workspace/google-sign-in.png)

    If you are already signed in to Google in this browser, Google can skip this page and send you straight back to Patrolli. To use another account, open Patrolli in a private browser window.

3. **Check the clusters**

    Google sends you back to Patrolli. The box at the top right lists every cluster where you have an account. Pick a cluster to see only its data, or switch to another one at any time.

::: warning
Users must sign in with Google again when their token expires, usually after one hour. The web interface does not request a refresh token from Google yet, so it cannot renew the session by itself.
:::

## Move from Keycloak

Users that signed in with Keycloak before are still linked to their Keycloak account. Do this for each user in each cluster, signed in as `admin` with its password:

1. In **User Management**, edit the user. Turn off **Allow SSO** and click **Save**. This removes the link to the Keycloak account.
2. Edit the user again. Change the **Username** to the Google email address, turn on **Allow SSO**, and click **Save**.

The next sign-in with Google links the user to the Google account.

## Troubleshooting

1. **Google shows `redirect_uri_mismatch`**

    `redirect_uri` in `config-web.yaml` differs from the address under **Authorized redirect URIs**. Compare the scheme, the domain name, and the path. A change at Google can take from five minutes to a few hours.

2. **Google shows `org_internal`**

    The account does not belong to your organization. Choose another account. If the account is correct, check that the Google Cloud project belongs to the same organization.

3. **You are back on the Patrolli sign-in page, or a cluster is missing from the list**

    The clusters rejected the token. Read the errors that they returned:

    ```sh
    docker logs patrolli-web 2>&1 | grep "Error Detail"
    ```

    - **`Invalid ID token`:** the token does not match the `oidc` block. Check that `audience` is the client ID, that `issuer` is `https://accounts.google.com` without a slash at the end, that `username_claim_path` is `email`, and that `token_source` in `config-web.yaml` is `id_token`.
    - **`No Patrolli account exists for this login`:** the cluster has no active user with this email address as its **Username** (the **Email** field does not count), the user has **Allow SSO** off, or the user is linked to another account. For the last case, follow [Move from Keycloak](#move-from-keycloak).
    - **`SSO is disabled for this account`:** turn on **Allow SSO** for the user in that cluster.
    - **`This account is disabled`:** set the **Status** of the user in that cluster back to **Active**.
    - **`Identity provider unreachable`:** the node cannot reach `https://www.googleapis.com`. Check its outbound HTTPS access.

## Next steps

- Read what every OIDC setting does in [Authentication](./authentication#settings).
- Learn how the nodes of one cluster share the work in [Clustering](./clustering).
