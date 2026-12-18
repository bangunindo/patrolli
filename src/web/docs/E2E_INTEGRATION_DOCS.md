# Web E2E Stack & GitHub Actions CI Guide

This guide is intended for DevOps and engineers to run and integrate frontend E2E testing (`src/web`) into GitHub Actions CI as well as on a new local machine.

---

## 1. E2E Stack Architecture

The Web E2E suite (`pnpm test:e2e`) tests the Nuxt SSR + Nitro BFF application end-to-end against real backend services:

| Service      | Image / Runtime                                       | Host Port         | Role                                                                          |
| ------------ | ----------------------------------------------------- | ----------------- | ----------------------------------------------------------------------------- |
| `postgres`   | `postgres:18-alpine`                                  | `127.0.0.1:5432`  | Database for `patrolli` (`patrolli`, `patrolli1`) and `keycloak` (`keycloak`) |
| `keycloak`   | `quay.io/keycloak/keycloak:26.7.1`                    | `127.0.0.1:8443`  | OIDC SSO Identity Provider (`https://kc.localtest.me:8443/realms/patrolli`)   |
| `patrolli`   | `${PATROLLI_CORE_IMAGE}`                              | `127.0.0.1:8080`  | Primary Patrolli Core cluster (local auth + OIDC)                             |
| `patrolli_1` | `${PATROLLI_CORE_IMAGE}`                              | `127.0.0.1:30001` | Secondary cluster for multi-cluster switching tests                           |
| `frontend`   | Playwright `webServer` (`pnpm build && pnpm preview`) | `3000`            | Nuxt/Nitro BFF server (`https://localhost:3000`)                              |

---

## 2. `src/web/dev/` Directory Structure

```text
src/web/dev/
├── .dockerignore
├── docker-compose.yml               # E2E backend stack definition (uses named volume postgres-data)
├── init.sql                         # Initializes keycloak & patrolli1 DBs on first Postgres creation
├── setup.sh                         # Main script: generates certs, ephemeral secrets, and renders templates
├── ssl.sh                           # Root CA + server certs generator (frontend & keycloak)
├── certs/
│   ├── root.cnf                     # Root CA configuration
│   ├── frontend.cnf                 # SAN: localhost, 127.0.0.1
│   ├── keycloak.cnf                 # SAN: kc.localtest.me, localhost, 127.0.0.1
│   ├── csr/                         # (Gitignored) Temporary CSRs
│   └── ssl/                         # (Gitignored) Generated *.crt, *.key, *.srl files
├── config/
│   ├── backend/
│   │   ├── patrolli-0-config.template.yaml
│   │   └── patrolli-1-config.template.yaml
│   ├── frontend/
│   │   └── config-web.template.yaml
│   └── keycloak/
│       └── realm-config.template.json
├── .env                             # (Gitignored) Ephemeral secrets for docker compose
└── .generated/                      # (Gitignored) Rendered runtime configs
```

---

## 3. Setup Mechanism & Secret Security

No TLS private keys or static secrets are stored in Git:

1. **`./dev/ssl.sh`**:
    - Generates the CA, `frontend.crt/.key`, and `keycloak.crt/.key` using `openssl`.
    - Sets `chmod 600` on `ssl/ca.key` & `ssl/frontend.key`, and `chmod 644` on `ssl/*.crt` & `ssl/keycloak.key` so non-root containers (such as Keycloak `uid 1000` on Linux runners) can read keys mounted `:ro`.
2. **`./dev/setup.sh`**:
    - Runs `ssl.sh`.
    - Generates random ephemeral secrets (`E2E_JWT_SECRET`, `E2E_OIDC_SECRET`, `E2E_SECRET_KEY`, `E2E_SECRET_KEY_1`, `E2E_POSTGRES_PASSWORD`, `E2E_KC_BOOTSTRAP_PASSWORD`, `E2E_ADMIN_PASSWORD`) and writes them to `dev/.env` (`chmod 600`). All values can be overridden via environment variables before running the script.
    - Renders all `*.template.*` files into `dev/.generated/` (with `chmod 600` on `config-web.yaml`) and copies `config-web.yaml` to `src/web/config-web.yaml` (if it does not exist yet, or always overwrites when passed the `--force` flag).
    - If `GITHUB_ENV` is active (in GitHub Actions), masks passwords (`::add-mask::`) and exports `E2E_USERNAME=admin` and `E2E_PASSWORD=${E2E_ADMIN_PASSWORD}`.
3. **`playwright.config.ts`**:
    - Locally, if `E2E_PASSWORD` is not already set in the shell, `playwright.config.ts` reads only `E2E_ADMIN_PASSWORD` from `dev/.env` (using `node:util` `parseEnv`) without loading other backend secrets into the Playwright environment.
    - The frontend config file can be pointed via the `CONFIG_FILE` env var, falling back to `src/web/config-web.yaml` by default.

---

## 4. Running E2E on a New Machine (Local)

Prerequisites: **Docker & Docker Compose**, **Node.js 24**, **OpenSSL**.

Node.js 22 with npm 9 does not work: `npm ci` fails with `EBADPLATFORM` on an optional `@oxc-parser` binding. Ports `5432`, `8443`, `8080`, `30001` and `3000` must be free on localhost.

```bash
cd src/web

# 1. Install dependencies & Playwright browsers
pnpm install --frozen-lockfile
pnpm exec playwright install chromium --with-deps

# 2. Generate TLS certificates & ephemeral configs
./dev/setup.sh --force

# 3. Start the backend stack & wait until healthy
docker compose -f dev/docker-compose.yml up -d --wait

# 4. Run E2E tests
pnpm test:e2e

# 5. Clean up when finished (optional: -v removes the Postgres volume)
docker compose -f dev/docker-compose.yml down -v
```

> [!NOTE]
> If you are offline or public DNS does not resolve `*.localtest.me`, add `127.0.0.1 kc.localtest.me` to `/etc/hosts`.

To test against the core of your checkout instead of the released image:

```bash
docker build -t patrolli-core:local ../core
PATROLLI_CORE_IMAGE=patrolli-core:local PATROLLI_CORE_PULL_POLICY=never \
    docker compose -f dev/docker-compose.yml up -d --wait
```

---

## 5. GitHub Actions CI Integration

The suite runs from the reusable workflow `.github/workflows/web-e2e.yaml`, called by `ci.yaml`:

| When                                              | `patrolli-core` image under test                              | Effect of a failure                                     |
| ------------------------------------------------- | ------------------------------------------------------------- | ------------------------------------------------------- |
| Pull requests that touch `src/web/` or `.github/` | Core of the PR's `src/core` tree (normally the one on `main`) | `ci-ok` fails, the PR cannot merge                      |
| Pushes to `main`                                  | New amd64 image or verified image of the same core tree       | The `main` run fails, and that commit can't be released |

It does **not** run for core-only pull requests. Core and web have different owners and core is allowed to break web on `main`; a red `main` blocks nothing except a release of that commit.

### A. Which core image is used

Upstream pushes to `main` build core, web and docs for `linux/amd64` and `linux/arm64` and push them to GHCR only, tagged by the Git tree hash of their directory:

```bash
ghcr.io/bangunindo/patrolli-core:tree-$(git rev-parse HEAD:src/core)
ghcr.io/bangunindo/patrolli-web:tree-$(git rev-parse HEAD:src/web)
```

The tree hash only changes when something under that directory changes, so:

- A push to `main` that does not change an image finds its tag already published and skips building it.
- When publishing core, `core-amd64` sends the same immutable digest to the Playwright shards and the multi-architecture merge. Tests can start before ARM64 finishes. `ci-ok` waits for tests, lint, web E2E and all required image jobs, including the merge and attestation.
- Otherwise `prepare-core` looks up the tree tag, verifies the digest's attestation from `ci.yaml` on `main` and checks that the revision recorded in the image has the expected `src/core` tree. All three shards pull that exact digest.
- If the tag is missing or fails verification, `prepare-core` builds once for `linux/amd64`. Like `core-amd64`, it restores the `core-release` Cargo cache, builds natively and packages the executable using the Dockerfile's `binary` context. Runtime layers come only from a verified `buildcache-amd64` digest or a fresh build. The shards load the same run's `patrolli-core-amd64` artifact, without registry write access.

The GHCR packages must stay **public** so forks can pull without logging in. `tree-*` tags accumulate; clean them up with a retention rule on the package. Release tags reuse the per-arch images of a `tree-*` tag, which GHCR lists as untagged versions, so the rule may delete `tree-*` versions but **must not** delete untagged ones.

### B. Release gate

`build.yaml` (`v<semver>` tags) runs no tests, no e2e and no builds. It only publishes if the tagged commit is on `main` and its `ci.yaml` run from the push to `main` succeeded. That run covered the tests and this e2e, and published the `tree-*` images, which the release then tags with the version (on GHCR and Docker Hub) unchanged. Tag a commit that `main` pointed at (CI only runs for the head of each push) after its run is green; if the run is still going, re-run the release workflow once it succeeds.

### C. What each shard does

1. Sets up the Node version from `package.json` and maps `kc.localtest.me` to `127.0.0.1` in `/etc/hosts`.
2. Uses `PATROLLI_CORE_PULL_POLICY=always` for a published digest or `never` for the local image loaded from the artifact.
3. Runs `pnpm install --frozen-lockfile` and `./dev/setup.sh --force`.
4. Starts the stack, installs Chromium and builds Nuxt in parallel. Only Postgres has a healthcheck, so after `docker compose up -d --wait` the job polls both core `/health` endpoints and the Keycloak realm.
5. Runs `pnpm test:e2e --workers=2 --shard=<N>/3` with `CONFIG_FILE=dev/.generated/config-web.yaml` and two retries. `E2E_PREBUILT=1` tells Playwright to preview the build from step 4.
6. On failure, prints the backend logs and uploads `test-results` (traces and screenshots) as the `playwright-report-shard-<N>` artifact, kept for 7 days.

Reference timings on a 22-core machine with nothing cached: `pnpm install --frozen-lockfile` 45s, Chromium download 25s, stack start 45s, e2e run 3 minutes (including a 20s Nuxt build).

---

## 6. License Compliance, Linting, & Docker Build Isolation

- **AGPL-3.0 / REUSE (`fsfe/reuse-action`)**:
    - Every new file in `src/web/dev/` must have `SPDX-FileCopyrightText` & `SPDX-License-Identifier` (`AGPL-3.0-only`) headers, or be covered in `/REUSE.toml` (such as `**/*.json`, `**/*.md`, `src/web/dev/certs/*.cnf`, and `src/web/dev/.dockerignore`).
- **Prettier & ESLint (`pnpm lint`)**:
    - `src/web/.prettierignore` ignores `dev` so Compose/YAML/JSON config files do not trigger formatting errors when running `prettier --check .`.
- **Docker Build Hygiene (`src/web/.dockerignore`)**:
    - `.env`, `.env.*`, `config-web.yaml`, `config-web.yml`, and `dev` are included in `src/web/.dockerignore` so local E2E artifacts are not bundled into the production `src/web/Dockerfile` image build.

---

## 7. Troubleshooting

- **Keycloak fails to read `/opt/keycloak/conf/keycloak.key` (`Permission denied`)**:
    - Re-run `./dev/ssl.sh` or ensure the key permission is `644`.
- **Keycloak SSO setup times out on the _"Update Account Information"_ page**:
    - Users in `realm-config.template.json` must have `email`, `firstName`, `lastName`, and `"requiredActions": []`. If you modify the template after the DB has already been initialized, reset the volume first with `docker compose -f dev/docker-compose.yml down -v`.
- **Login setup fails with `401 Invalid credentials`**:
    - Ensure the containers are started after running `./dev/setup.sh` so `E2E_ADMIN_PASSWORD` in `dev/.env` matches what `playwright.config.ts` reads.
- **Pipeline test fails with _"At least one host must be assigned"_**:
    - Ensure `pipeline-builder.spec.ts` and `pipeline-management.spec.ts` use the `apiHelper.createHost(...)` helper (already implemented to run cleanly on an empty DB).
